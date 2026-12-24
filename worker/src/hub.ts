interface HubState {
  active: Record<string, string | null>;
  queues: Record<string, string[]>;
}

interface EnvLike {
  [key: string]: unknown;
}

/**
 * One Durable Object instance per repository. It serialises per-environment
 * deployment locks and fans out small live-update events to every open tab.
 */
export class DeploymentHub {
  private state: DurableObjectState;
  private env: EnvLike;
  private ready: Promise<void>;

  constructor(state: DurableObjectState, env: EnvLike) {
    this.state = state;
    this.env = env;
    this.ready = this.state.blockConcurrencyWhile(async () => {
      const stored = (await this.state.storage.get<HubState>("hub")) || null;
      if (!stored) {
        await this.state.storage.put("hub", { active: {}, queues: {} } satisfies HubState);
      }
    });
  }

  private async load(): Promise<HubState> {
    await this.ready;
    return (await this.state.storage.get<HubState>("hub")) || { active: {}, queues: {} };
  }

  private async save(hub: HubState): Promise<void> {
    await this.state.storage.put("hub", hub);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/ws") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server);
      try {
        server.send(JSON.stringify({ type: "hello", at: new Date().toISOString() }));
      } catch { /* ignore */ }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (path === "/broadcast" && request.method === "POST") {
      const body = await request.json().catch(() => ({ type: "refresh" }));
      this.broadcast(body);
      return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
    }

    if (path === "/state" && request.method === "GET") {
      const hub = await this.load();
      return new Response(JSON.stringify(hub), { headers: { "content-type": "application/json" } });
    }

    if (path === "/enqueue" && request.method === "POST") {
      const body = (await request.json()) as { env: string; actionId: string };
      const hub = await this.load();
      hub.active[body.env] ??= null;
      hub.queues[body.env] ??= [];
      if (!hub.active[body.env]) {
        hub.active[body.env] = body.actionId;
        await this.save(hub);
        return new Response(JSON.stringify({ start: true, position: 0 }), { headers: { "content-type": "application/json" } });
      }
      if (hub.active[body.env] === body.actionId) {
        return new Response(JSON.stringify({ start: true, position: 0 }), { headers: { "content-type": "application/json" } });
      }
      if (!hub.queues[body.env].includes(body.actionId)) hub.queues[body.env].push(body.actionId);
      await this.save(hub);
      return new Response(
        JSON.stringify({ start: false, position: hub.queues[body.env].length }),
        { headers: { "content-type": "application/json" } },
      );
    }

    if (path === "/complete" && request.method === "POST") {
      const body = (await request.json()) as { env: string; actionId: string };
      const hub = await this.load();
      hub.active[body.env] ??= null;
      hub.queues[body.env] ??= [];
      if (hub.active[body.env] === body.actionId) {
        hub.active[body.env] = hub.queues[body.env].shift() || null;
      } else {
        hub.queues[body.env] = hub.queues[body.env].filter((id) => id !== body.actionId);
      }
      await this.save(hub);
      return new Response(JSON.stringify({ nextId: hub.active[body.env] }), {
        headers: { "content-type": "application/json" },
      });
    }

    if (path === "/cancel" && request.method === "POST") {
      const body = (await request.json()) as { env: string; actionId: string };
      const hub = await this.load();
      hub.queues[body.env] ??= [];
      const wasQueued = hub.queues[body.env].includes(body.actionId);
      hub.queues[body.env] = hub.queues[body.env].filter((id) => id !== body.actionId);
      await this.save(hub);
      return new Response(JSON.stringify({ cancelled: wasQueued, active: hub.active[body.env] === body.actionId }), {
        headers: { "content-type": "application/json" },
      });
    }

    if (path === "/clear" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { env?: string; actionId?: string; nextId?: string | null };
      const hub = await this.load();
      if (body.env) {
        hub.active[body.env] ??= null;
        hub.queues[body.env] ??= [];
        if (!body.actionId || hub.active[body.env] === body.actionId) hub.active[body.env] = body.nextId || null;
        if (body.actionId) hub.queues[body.env] = hub.queues[body.env].filter((id) => id !== body.actionId);
        if (body.nextId === undefined) hub.active[body.env] = hub.active[body.env] || null;
      }
      await this.save(hub);
      return new Response(JSON.stringify(hub), { headers: { "content-type": "application/json" } });
    }

    return new Response("not found", { status: 404 });
  }

  broadcast(payload: unknown): void {
    const text = JSON.stringify(payload);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        try { ws.close(1011, "send failed"); } catch { /* ignore */ }
      }
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      try { ws.send("pong"); } catch { /* ignore */ }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try { ws.close(code, reason); } catch { /* ignore */ }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try { ws.close(1011, "error"); } catch { /* ignore */ }
  }
}
