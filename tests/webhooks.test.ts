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

  test("Beszel Shoutrrr template=json separates CPU vs Disk fingerprints and auto-resolves on recovery text", () => {
    const store = new PanikStore(":memory:");

    const cpuAlert = handleBeszelWebhook(store, {
      title: "fx505 CPU usage above 90%",
      message: "CPU reached 96.4% (critical)",
    });
    expect(cpuAlert.action).toBe("filed");
    expect(cpuAlert.notify).toBe(true);
    expect(cpuAlert.card?.host).toBe("fx505");
    expect(cpuAlert.card?.service).toBe("cpu");
    expect(cpuAlert.card?.fingerprint).toBe("beszel:fx505:cpu");
    expect(cpuAlert.card?.severity).toBe("p1");

    const diskAlert = handleBeszelWebhook(store, {
      title: "fx505 Disk usage above 85%",
      message: "Root filesystem at 89%",
    });
    expect(diskAlert.action).toBe("filed");
    expect(diskAlert.card?.id).not.toBe(cpuAlert.card?.id);
    expect(diskAlert.card?.host).toBe("fx505");
    expect(diskAlert.card?.service).toBe("disk");
    expect(diskAlert.card?.fingerprint).toBe("beszel:fx505:disk");

    const memAlert = handleBeszelWebhook(store, {
      title: "m1 RAM usage high",
      message: "Memory at 91%",
    });
    expect(memAlert.card?.fingerprint).toBe("beszel:m1:memory");

    const tempAlert = handleBeszelWebhook(store, {
      title: "yeti thermal warning",
      message: "Package temperature 88C",
    });
    expect(tempAlert.card?.fingerprint).toBe("beszel:yeti:temp");

    const bwAlert = handleBeszelWebhook(store, {
      title: "fx505 network spike",
      message: "Bandwidth exceeded 900 Mbps",
    });
    expect(bwAlert.card?.fingerprint).toBe("beszel:fx505:bandwidth");

    const connAlert = handleBeszelWebhook(store, {
      title: "rpi disconnected",
      message: "Agent connection lost",
    });
    expect(connAlert.card?.fingerprint).toBe("beszel:rpi:status");

    // Recovery of CPU resolves only CPU, leaving Disk open
    const cpuRecovered = handleBeszelWebhook(store, {
      title: "fx505 CPU usage back to normal",
      message: "CPU is now 14.2% (below threshold)",
    });
    expect(cpuRecovered.action).toBe("resolved");
    expect(cpuRecovered.notify).toBe(false);
    expect(cpuRecovered.card?.id).toBe(cpuAlert.card?.id);
    expect(cpuRecovered.card?.status).toBe("kalm");

    const diskStillOpen = store.getCard(diskAlert.card!.id);
    expect(diskStillOpen?.card.status).toBe("panik");

    // Recovery of Disk and connection
    const diskRecovered = handleBeszelWebhook(store, {
      title: "fx505 Disk usage returned to normal",
      message: "Storage usage 70%",
    });
    expect(diskRecovered.action).toBe("resolved");
    expect(diskRecovered.card?.status).toBe("kalm");

    const connRestored = handleBeszelWebhook(store, {
      title: "rpi connection restored",
      message: "Agent is back up",
    });
    expect(connRestored.action).toBe("resolved");
    expect(connRestored.card?.status).toBe("kalm");

    store.close();
  });
});
