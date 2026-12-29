// The module scripts/build-chat-web.mjs makes. Declared here so that a typecheck needs no Rust build.
declare module "*/chat_web.js" {
  export default function init(): Promise<unknown>;
  export function start(
    uid: string,
    saved: Uint8Array | undefined,
    save: (secrets: Uint8Array | undefined) => Promise<void>
  ): Promise<boolean>;
  export function call(
    channel: string,
    args: string,
    roomsChanged: (rooms: string) => void
  ): Promise<string>;
}
