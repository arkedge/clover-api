import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startFakeClover } from "./fake-clover";
import { appPort } from "../playwright.config";

// 偽の Clover を立て、Clover UI をそこへ mTLS で繋がせて起動する。
// E2E_APP_IMAGE を渡すとそのコンテナイメージを起動し、無ければ build 済みの server を `pnpm start` で起動する。

function generateCertificates(dir: string) {
  const openssl = (...args: string[]) =>
    execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });

  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=clover-ui-e2e-ca",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
  );

  const issue = (name: string, subject: string, extensions: string) => {
    writeFileSync(path.join(dir, `${name}.ext`), extensions);
    openssl(
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      subject,
      "-keyout",
      `${name}.key`,
      "-out",
      `${name}.csr`,
    );
    openssl(
      "x509",
      "-req",
      "-in",
      `${name}.csr`,
      "-CA",
      "ca.pem",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-days",
      "1",
      "-extfile",
      `${name}.ext`,
      "-out",
      `${name}.pem`,
    );
  };

  issue(
    "server",
    "/CN=localhost",
    "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n",
  );
  issue("client", "/CN=clover-ui-e2e", "extendedKeyUsage=clientAuth\n");

  const read = (file: string) => readFileSync(path.join(dir, file), "utf8");
  return {
    caPath: path.join(dir, "ca.pem"),
    ca: read("ca.pem"),
    server: { cert: read("server.pem"), key: read("server.key") },
    client: { cert: read("client.pem"), key: read("client.key") },
  };
}

function startApp(env: Record<string, string>, certDir: string) {
  const image = process.env.E2E_APP_IMAGE;
  let app: ChildProcess;
  let stop: () => void;

  if (image) {
    const name = `clover-ui-e2e-${process.pid}`;
    app = spawn(
      "docker",
      [
        "run",
        "--rm",
        "--name",
        name,
        "--network",
        "host",
        "--volume",
        `${certDir}:${certDir}:ro`,
        ...Object.keys(env).flatMap((key) => ["--env", key]),
        image,
      ],
      { env: { ...process.env, ...env }, stdio: "inherit" },
    );
    stop = () => execFileSync("docker", ["rm", "--force", name]);
  } else {
    // pnpm の子の server まで止めるため、process group ごと起動して止める。
    app = spawn("pnpm", ["start"], {
      env: { ...process.env, ...env },
      stdio: "inherit",
      detached: true,
    });
    stop = () => process.kill(-app.pid!);
  }

  return { app, stop };
}

async function waitForHealthcheck(app: ChildProcess) {
  const url = `http://localhost:${appPort}/healthcheck`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) {
      throw new Error(`Clover UI exited with code ${app.exitCode}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch {
      // まだ listen していない
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Clover UI did not respond at ${url}`);
}

async function assertPortIsFree() {
  const inUse = await fetch(`http://localhost:${appPort}/`).then(
    () => true,
    () => false,
  );
  if (inUse) {
    throw new Error(
      `port ${appPort} is already in use. Stop the server or set E2E_PORT.`,
    );
  }
}

export default async function globalSetup() {
  await assertPortIsFree();

  const certDir = mkdtempSync(path.join(tmpdir(), "clover-ui-e2e-"));
  const certs = generateCertificates(certDir);

  const clover = await startFakeClover({
    ca: certs.ca,
    cert: certs.server.cert,
    key: certs.server.key,
  });

  // 本番の task definition と同じく、証明書と秘密鍵は PEM の文字列で渡す。
  const { app, stop } = startApp(
    {
      PORT: String(appPort),
      CLOVER_BASE_URL: `https://localhost:${clover.port}`,
      CLOVER_CLIENT_CERT: certs.client.cert,
      CLOVER_CLIENT_KEY: certs.client.key,
      NODE_EXTRA_CA_CERTS: certs.caPath,
    },
    certDir,
  );

  try {
    await waitForHealthcheck(app);
  } catch (err) {
    stop();
    await clover.close();
    rmSync(certDir, { recursive: true, force: true });
    throw err;
  }

  return async () => {
    stop();
    await clover.close();
    rmSync(certDir, { recursive: true, force: true });
  };
}
