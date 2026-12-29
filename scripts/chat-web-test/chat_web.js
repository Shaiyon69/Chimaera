// Takes the place of out/chat-web/chat_web.js in the test page's worker: the build with the
// in-memory server, plus a record of what was on disk when a message reached that server.
/* global globalThis, FileSystemSyncAccessHandle */
import init, {
  call as realCall,
  start,
} from "../../out/chat-web-test/chat_web.js";

const files = FileSystemSyncAccessHandle.prototype;
const { write, flush } = files;
const unflushed = new Set();
let writes = 0;
files.write = function (...args) {
  unflushed.add(this);
  writes++;
  return write.apply(this, args);
};
files.flush = function () {
  unflushed.delete(this);
  return flush.apply(this);
};

let hold = false;
let arrival;
globalThis.chatArrived = () => {
  arrival = { writes, unflushed: unflushed.size };
  if (!hold) return;
  globalThis.postMessage({ arrived: true });
  // Until the page ends this worker.
  for (;;);
};

const call = async (channel, args, roomsChanged) => {
  writes = 0;
  arrival = undefined;
  hold = channel === "test:send" && JSON.parse(args)[4].startsWith("hold ");
  const answer = await realCall(channel, args, roomsChanged);
  return arrival ? JSON.stringify({ ...JSON.parse(answer), arrival }) : answer;
};

export { call, start };
export default init;
