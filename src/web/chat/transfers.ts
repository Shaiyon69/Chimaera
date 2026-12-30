// Reports how far large files are. The Rust code uses the worker's `fetch`, which says nothing
// about an upload, so those go out with XMLHttpRequest instead.

/** Smaller files are gone before a number helps. */
const LARGE_BYTES = 1024 * 1024;
const FILES = "/storage/v1/object/";

export type Report = (transfer: {
  id: number;
  up: boolean;
  done: number;
  total: number;
}) => void;

export const watchTransfers = (report: Report, end: (id: number) => void) => {
  const plainFetch = globalThis.fetch;
  let lastId = 0;

  /** Speaks only when the whole percent changes. */
  const progress = (up: boolean, total: number) => {
    const id = ++lastId;
    let shown = -1;
    return {
      at: (done: number) => {
        const percent = Math.floor((done / total) * 100);
        if (percent === shown) return;
        shown = percent;
        report({ id, up, done, total });
      },
      end: () => end(id),
    };
  };

  const upload = async (request: Request, body: ArrayBuffer) => {
    const { at, end: finish } = progress(true, body.byteLength);
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    try {
      at(0);
      await new Promise<void>((resolve, reject) => {
        const aborted = () =>
          reject(new DOMException("The upload was stopped", "AbortError"));
        if (request.signal.aborted) return aborted();
        xhr.open(request.method, request.url);
        xhr.responseType = "arraybuffer";
        request.headers.forEach((value, name) =>
          xhr.setRequestHeader(name, value)
        );
        xhr.upload.onprogress = ({ loaded }) =>
          at(Math.min(loaded, body.byteLength));
        xhr.onload = () => resolve();
        xhr.onerror = () => reject(new TypeError("The upload failed"));
        xhr.onabort = aborted;
        request.signal.addEventListener("abort", abort);
        xhr.send(body);
      });
      return new Response(xhr.response, {
        status: xhr.status,
        headers: {
          "content-type": xhr.getResponseHeader("content-type") ?? "",
        },
      });
    } finally {
      request.signal.removeEventListener("abort", abort);
      finish();
    }
  };

  const counted = (response: Response, total: number) => {
    const { at, end: finish } = progress(false, total);
    let done = 0;
    at(0);
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        done += chunk.byteLength;
        at(Math.min(done, total));
        controller.enqueue(chunk);
      },
    });
    // A failure also reaches the reader, through the stream it reads.
    response.body?.pipeTo(counter.writable).then(finish, finish);
    return new Response(counter.readable, {
      status: response.status,
      headers: response.headers,
    });
  };

  const watched = async (request: Request) => {
    if (request.method === "POST") {
      const body = await request.clone().arrayBuffer();
      return body.byteLength < LARGE_BYTES
        ? plainFetch(request)
        : upload(request, body);
    }
    const response = await plainFetch(request);
    const total = Number(response.headers.get("content-length"));
    return request.method === "GET" &&
      response.ok &&
      response.body &&
      total >= LARGE_BYTES
      ? counted(response, total)
      : response;
  };

  globalThis.fetch = async (input, init) => {
    if (
      !(input instanceof Request) ||
      !new URL(input.url).pathname.startsWith(FILES)
    )
      return plainFetch(input, init);
    const response = await watched(input);
    // A made-up response has no address, and the Rust side stops without one.
    if (!response.url)
      Object.defineProperty(response, "url", { value: input.url });
    return response;
  };
};
