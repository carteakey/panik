import { describe, expect, test } from "bun:test";
import { PanikStore } from "../src/db.ts";
import {
  handleBeszelWebhook,
  handleGenericWebhook,
  handleUptimeKumaWebhook,
  handleWatchtowerWebhook,
} from "../src/webhooks.ts";

describe("webhooks", () => {
  test("Uptime Kuma DOWN -> dedup -> UP auto-resolves", () => {
    const store = new PanikStore(":memory:");

    const down1 = handleUptimeKumaWebhook(store, {
      monitor: { id: 42, name: "Navidrome Pi", url: "http://pi-node:4533" },
      heartbeat: { status: 0, msg: "502 Bad Gateway" },
    });
    expect(down1.action).toBe("filed");
    expect(down1.notify).toBe(true);
    expect(down1.card?.kind).toBe("service_down");
    expect(down1.card?.severity).toBe("p1");
    expect(down1.card?.host).toBe("rpi");

    const down2 = handleUptimeKumaWebhook(store, {
      monitor: { id: 42, name: "Navidrome Pi", url: "http://pi-node:4533" },
      heartbeat: { status: 0, msg: "502 Bad Gateway" },
    });
    expect(down2.action).toBe("deduplicated");
    expect(down2.notify).toBe(false);

    const up = handleUptimeKumaWebhook(store, {
      monitor: { id: 42, name: "Navidrome Pi" },
      heartbeat: { status: 1, msg: "200 OK" },
    });
    expect(up.action).toBe("resolved");
    expect(up.card?.status).toBe("kalm");
    store.close();
  });

  test("Beszel and Watchtower webhooks file and deduplicate", () => {
    const store = new PanikStore(":memory:");

    const b1 = handleBeszelWebhook(store, {
      host: "fx505",
      metric: "disk",
      title: "fx505 /mnt/storage at 98% full",
      message: "Disk usage critical",
    });
    expect(b1.action).toBe("filed");
    expect(b1.card?.kind).toBe("host_health");
    expect(b1.card?.severity).toBe("p1");

    const w1 = handleWatchtowerWebhook(store, {
      host: "fx505",
      service: "home-assistant",
      message: "New image digest ready",
    });
    expect(w1.action).toBe("filed");
    expect(w1.card?.kind).toBe("update");
    expect(w1.card?.severity).toBe("p3");

    const g1 = handleGenericWebhook(store, {
      title: "Custom drift",
      host: "m1",
      fingerprint: "drift:m1:caddy",
      severity: "p2",
      tags: ["caddy"],
    });
    expect(g1.action).toBe("filed");

    const gResolve = handleGenericWebhook(store, {
      action: "resolve",
      fingerprint: "drift:m1:caddy",
      fixSummary: "Reloaded Caddy",
    });
    expect(gResolve.action).toBe("resolved");
    expect(gResolve.card?.status).toBe("kalm");
    store.close();
  });
});
