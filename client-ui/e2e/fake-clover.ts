import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { CloverService } from "../app/gen/aegs/clover/v1/clover_service_pb";
import { Contact_Status } from "../app/gen/aegs/clover/v1/models_pb";

// e2e で Clover UI が繋ぐ偽の Clover。本物と同じく gRPC over TLS で、クライアント証明書を求める。
// データは固定で、cancelContact だけが状態を変える。

export const satellite = { id: 1n, name: "E2E-SAT" };

export const groundStations = [
  { id: 10n, name: "E2E-GS-A", location: { latitude: 35, longitude: 139 } },
  { id: 20n, name: "E2E-GS-B", location: { latitude: 43, longitude: 141 } },
];

const HOUR = 60 * 60 * 1000;

function contacts(now: Date) {
  return [
    {
      id: 100n,
      satelliteId: satellite.id,
      groundStationId: 10n,
      status: Contact_Status.SCHEDULED,
      startTime: timestampFromDate(new Date(now.getTime() + 24 * HOUR)),
      endTime: timestampFromDate(new Date(now.getTime() + 24 * HOUR + 600_000)),
      createTime: timestampFromDate(now),
      updateTime: timestampFromDate(now),
    },
    {
      id: 101n,
      satelliteId: satellite.id,
      groundStationId: 20n,
      status: Contact_Status.COMPLETED,
      startTime: timestampFromDate(new Date(now.getTime() - 24 * HOUR)),
      endTime: timestampFromDate(new Date(now.getTime() - 24 * HOUR + 600_000)),
      createTime: timestampFromDate(new Date(now.getTime() - 48 * HOUR)),
      updateTime: timestampFromDate(new Date(now.getTime() - 24 * HOUR)),
    },
  ];
}

export interface Tls {
  ca: string;
  cert: string;
  key: string;
}

export async function startFakeClover(tls: Tls) {
  const state = contacts(new Date());

  const findContact = (contactId: bigint) => {
    const contact = state.find((c) => c.id === contactId);
    if (!contact) {
      throw new ConnectError("contact not found", Code.NotFound);
    }
    return contact;
  };

  const handler = connectNodeAdapter({
    routes: (router) =>
      router.service(CloverService, {
        listSatellites: () => ({ satellites: [satellite] }),
        getSatellite: ({ satelliteId }) => {
          if (satelliteId !== satellite.id) {
            throw new ConnectError("satellite not found", Code.NotFound);
          }
          return { satellite };
        },
        getLatestTLE: () => {
          throw new ConnectError("no TLE registered", Code.NotFound);
        },
        getSatelliteStats: () => ({
          total: { contactCount: 3n, totalContactDuration: { seconds: 1800n } },
          groundStationStats: [
            {
              groundStationId: 10n,
              stats: {
                contactCount: 1n,
                totalContactDuration: { seconds: 600n },
              },
            },
            {
              groundStationId: 20n,
              stats: {
                contactCount: 2n,
                totalContactDuration: { seconds: 1200n },
              },
            },
          ],
        }),
        listAvailableGroundStations: () => ({ groundStations }),
        getGroundStation: ({ groundStationId }) => {
          const groundStation = groundStations.find(
            (gs) => gs.id === groundStationId,
          );
          if (!groundStation) {
            throw new ConnectError("ground station not found", Code.NotFound);
          }
          return { groundStation };
        },
        listUpcomingContacts: () => ({
          contacts: state.filter(
            (c) =>
              c.status === Contact_Status.PENDING ||
              c.status === Contact_Status.SCHEDULED,
          ),
        }),
        listPastContacts: () => ({
          contacts: state.filter(
            (c) =>
              c.status !== Contact_Status.PENDING &&
              c.status !== Contact_Status.SCHEDULED,
          ),
        }),
        getContact: ({ contactId }) => ({ contact: findContact(contactId) }),
        cancelContact: ({ contactId }) => {
          const contact = findContact(contactId);
          if (contact.status !== Contact_Status.SCHEDULED) {
            throw new ConnectError(
              "contact is not scheduled",
              Code.FailedPrecondition,
            );
          }
          contact.status = Contact_Status.CANCELED;
          contact.updateTime = timestampFromDate(new Date());
          return { contact };
        },
        listContactBlobFiles: ({ contactId }) => {
          findContact(contactId);
          return {
            blobFiles: [
              {
                url: "https://blob.example.com/e2e-downlink.bin",
                filename: "e2e-downlink.bin",
                size: 2048n,
              },
            ],
          };
        },
      }),
  });

  const server = http2.createSecureServer(
    {
      ca: tls.ca,
      cert: tls.cert,
      key: tls.key,
      requestCert: true,
      rejectUnauthorized: true,
    },
    handler,
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
