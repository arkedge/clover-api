# Clover UI

Clover API クライアントの GUI 参考実装。

## 技術スタック

- gRPC クライアント: [Protobuf-ES](https://github.com/bufbuild/protobuf-es) & [Connect-ES](https://github.com/connectrpc/connect-es)
- Web フレームワーク: [React Router v7](https://reactrouter.com/)
- UI ライブラリ: [Blueprint](https://blueprintjs.com/docs/) & [Tailwind CSS](https://tailwindcss.com/docs/)

## 開発

### 依存パッケージのインストール

パッケージマネージャとして [pnpm](https://pnpm.io/) を利用しています。

```console
$ corepack enable pnpm
$ pnpm install
```

### `.env` ファイルの作成

```console
$ cp .env.example .env
```

Clover のエンドポイントと認証情報を設定します。
詳細は[ドキュメントの「認証」の節](https://arkedge.github.io/clover-api/authentication.html)を参照してください。

### 開発サーバの起動

```console
$ pnpm run dev
```

### クライアントコードの生成

Protocol Buffers 定義から TypeScript のコードを [`app/gen`](app/gen) 以下に生成します。

```console
$ pnpm run gen:proto
```

### e2e テスト

偽の Clover ([`e2e/fake-clover.ts`](e2e/fake-clover.ts)) を手元に立て、Clover UI をそこへ mTLS で繋いで、ブラウザで画面を操作します。
証明書はテストのたびに `openssl` で作ります。

```console
$ pnpm exec playwright install chromium
$ pnpm run build
$ pnpm run test:e2e
```

コンテナイメージを試すときは、環境変数 `E2E_APP_IMAGE` にイメージを渡します。イメージは `docker run --network host` で起動します。

```console
$ docker build --build-arg NODE_VERSION=$(cat .nvmrc) -t clover-ui:e2e .
$ E2E_APP_IMAGE=clover-ui:e2e pnpm run test:e2e
```

## デプロイ

このディレクトリの [Dockerfile](Dockerfile) からビルドできるコンテナイメージは本番環境で使用できます。
GitHub Actions でビルドしたイメージを GitHub Container registry より配布しています。

https://github.com/arkedge/clover-api/pkgs/container/clover-ui
