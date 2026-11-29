// Runs once when the server process starts. The only job here is the Hedge Desk's
// daily routine (lib/hedge-daily.ts), which needs a timer that outlives requests.
// Loaded only in the Node server: the import is behind the runtime check so the
// file-reading code is never pulled into any other runtime.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startHedgeSchedule } = await import("./lib/hedge-daily");
  startHedgeSchedule();
}
