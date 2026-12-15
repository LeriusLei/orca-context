import { test, mountWorker, mockHost } from "orca/testing";
import * as worker from "./main.mjs";
const space = {
  id: "w",
  name: "App",
  kind: "folder",
  path: "/example",
  branch: null,
  hostId: "local",
};
const grant = ["agent:read", "history:read", "workspace:read", "storage:own"];
test("Host snapshot includes workspace, active agent and scoped session history", async () => {
  const host = mockHost({
    capabilities: grant,
    results: {
      "workspace.list": { workspaces: [space], truncated: false },
      "workspace.readContext": {
        workspaceId: "w",
        branch: "main",
        displayName: "App",
        terminals: [],
      },
      "agents.list": {
        agents: [
          {
            terminalId: "t",
            title: "Agent",
            agent: "codex",
            state: "working",
            stateStartedAt: 21,
            sessionId: "s",
          },
        ],
      },
      "agent.listSessions": {
        sessions: [
          {
            sessionId: "s",
            workspaceId: "w",
            hostId: "local",
            title: "Review",
            agent: "codex",
            createdAt: 4,
            updatedAt: 21,
            running: true,
            totalTokens: 704,
            messageCount: 3,
            branch: null,
          },
        ],
        truncated: false,
      },
    },
  });
  const instance = await mountWorker(worker, { host });
  const data: any = await instance.request("snapshot", { workspace: "w" });
  if (
    data.spaces.length !== 1 ||
    data.sessions[0]?.totalTokens !== 704 ||
    data.live[0]?.state !== "working" ||
    instance.refusals.length ||
    data.warnings.length
  )
    throw Error(JSON.stringify([data, instance.refusals]));
  await instance.deactivate();
});
test("Losing history access leaves the live panel usable", async () => {
  const host = mockHost({
    capabilities: grant.filter((k) => k !== "history:read"),
    results: {
      "workspace.list": { workspaces: [], truncated: false },
      "workspace.readContext": null,
      "agents.list": { agents: [] },
    },
  });
  const instance = await mountWorker(worker, { host });
  const data: any = await instance.request("snapshot", {});
  if (!data.warnings.includes("agent.listSessions") || data.sessions.length)
    throw Error("Missing partial flag");
  await instance.deactivate();
});

test("Snapshot excludes unexpected transcript and path fields", async () => {
  const host = mockHost({
    capabilities: grant,
    results: {
      "workspace.list": { workspaces: [], truncated: false },
      "workspace.readContext": null,
      "agents.list": {
        agents: [
          {
            title: "Review",
            agent: "codex",
            privateField: "private",
            sessionId: "s",
          },
        ],
      },
      "agent.listSessions": {
        sessions: [
          {
            sessionId: "s",
            hostId: "local",
            agent: "codex",
            title: "password=exampleCredential",
            workspaceId: "space::/private/checkout",
            cwd: "/private",
            transcript: "private",
          },
        ],
      },
    },
  });
  const instance = await mountWorker(worker, { host });
  const snapshot = await instance.request("snapshot", {});
  if (/exampleCredential|private/.test(JSON.stringify(snapshot)))
    throw Error("Unexpected field in panel snapshot");
  await instance.deactivate();
});
