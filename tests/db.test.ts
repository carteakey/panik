import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import { PanikError, PanikStore } from "../src/db.ts";
import { renderWikiIncident } from "../src/wiki-export.ts";

describe("PanikStore", () => {
  test("creates monotonic IDs, deduplicates by fingerprint, and escalates severity", () => {
    const store = new PanikStore(":memory:");

    const first = store.fileCard({
      title: "Jellyfin down on fx505",
      summary: "HTTP 502",
      kind: "service_down",
      severity: "p2",
      host: "fx505",
      service: "jellyfin",
      source: "uptime-kuma",
      fingerprint: "uk:jellyfin",
      tags: ["media"],
    });
    expect(first.deduplicated).toBe(false);
    expect(first.card.id).toBe("PNK-0001");
    expect(first.card.status).toBe("panik");

    const dup = store.fileCard({
      title: "Jellyfin down on fx505",
      summary: "Connection refused",
      kind: "service_down",
      severity: "p1",
      host: "fx505",
      service: "jellyfin",
      source: "uptime-kuma",
      fingerprint: "uk:jellyfin",
      tags: ["urgent"],
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.card.id).toBe("PNK-0001");
    expect(dup.card.severity).toBe("p1");
    expect(dup.card.tags).toEqual(["media", "urgent"]);

    const detail = store.getCard("PNK-0001");
    expect(detail?.events.length).toBe(2);
    expect(detail?.events[1]?.event_type).toBe("webhook_ping");
    store.close();
  });

  test("enforces claim leases and auto-expires stale claims", () => {
    let clock = Date.parse("2026-12-11T17:00:00.000Z");
    const store = new PanikStore(":memory:", {
      defaultLeaseMinutes: 15,
      now: () => new Date(clock),
    });

    const { card } = store.fileCard({ title: "Disk 95% on rpi", host: "rpi" });
    const claimed = store.claimCard(card.id, { agent: "labot", ttlMinutes: 10 });
    expect(claimed.status).toBe("investigating");
    expect(claimed.claimed_by).toBe("labot");

    expect(() =>
      store.claimCard(card.id, { agent: "orcherd" }),
    ).toThrow(PanikError);

    // Advance 11 minutes -> lease expires and returns to panik
    clock += 11 * 60_000;
    const listed = store.listCards({});
    expect(listed[0]?.status).toBe("panik");
    expect(listed[0]?.claimed_by).toBeNull();

    const reclaimed = store.claimCard(card.id, { agent: "orcherd" });
    expect(reclaimed.claimed_by).toBe("orcherd");
    store.close();
  });

  test("supports approval gate, resolution, reopen, and wiki export", () => {
    const store = new PanikStore(":memory:");
    const { card } = store.fileCard({
      title: "KPC HDMI-A-1 mini display",
      host: "yeti",
      kind: "hardware_os",
      severity: "p2",
      summary: "10% block on TV",
    });

    store.claimCard(card.id, { agent: "labot" });
    store.addEvidence(card.id, {
      actor: "labot",
      body: "Spectacle screenshot shows full 1920x1080 wallpaper.",
      confidence: "verified",
      commands: ["spectacle -f -b -n -o desktop.png"],
      renewLeaseMinutes: 45,
    });

    const { card: gated, approval } = store.requestApproval(card.id, {
      requestedBy: "labot",
      action: "Add KWIN_DRM_NO_DIRECT_SCANOUT=1 and restart Plasma",
      plan: "Edit kwin-igpu.sh and prompt user for session restart.",
      risk: "medium",
    });
    expect(gated.status).toBe("needs_human");
    expect(store.getStats().vibe).toBe("FULL PANIK");

    // Orcherd invariant: requester cannot approve their own gate
    expect(() =>
      store.decideApproval(approval.id, {
        state: "approved",
        decidedBy: "labot",
      }),
    ).toThrow(PanikError);

    const decided = store.decideApproval(approval.id, {
      state: "approved",
      decidedBy: "operator",
      note: "Go ahead",
    });
    expect(decided.card.status).toBe("investigating");

    const resolved = store.resolveCard(card.id, {
      actor: "labot",
      rca: "Multi-GPU scanout mismatch between i915 and nvidia-open",
      fixSummary: "Enabled KWIN_DRM_NO_DIRECT_SCANOUT=1",
    });
    expect(resolved.status).toBe("kalm");
    expect(store.getStats().vibe).toBe("KALM");

    // Orcherd finished-card guard: resolved card rejects new evidence until reopened
    expect(() =>
      store.addEvidence(card.id, { actor: "labot", body: "late note" }),
    ).toThrow(PanikError);

    const detail = store.getCard(card.id)!;
    const wiki = renderWikiIncident(detail);
    expect(wiki.filename).toBe("yeti-kpc-hdmi-a-1-mini-display.md");
    expect(wiki.markdown).toContain("status: resolved");
    expect(wiki.markdown).toContain("Multi-GPU scanout mismatch");
    expect(wiki.markdown).toContain("[verified]");
    expect(wiki.markdown).toContain("spectacle -f -b -n -o desktop.png");

    const feed = store.listEvents({ afterId: 0, limit: 20 });
    expect(feed.events.length).toBeGreaterThanOrEqual(5);
    expect(feed.last_event_id).toBe(feed.events[feed.events.length - 1]!.id);

    const reopened = store.reopenCard(card.id, "operator", "Regressed after reboot");
    expect(reopened.status).toBe("panik");
    expect(reopened.resolved_at).toBeNull();
    store.close();
  });

  test("tracks ntfy flap-damping cooldown per fingerprint and supports expiry", () => {
    let clock = Date.parse("2026-12-11T17:00:00.000Z");
    const store = new PanikStore(":memory:", {
      now: () => new Date(clock),
    });

    // Null fingerprint or disabled cooldown never suppresses
    expect(store.shouldNotifyFingerprint(null, 15)).toBe(true);
    store.recordFingerprintNotified(null);
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 0)).toBe(true);

    // First occurrence allowed
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 15)).toBe(true);
    store.recordFingerprintNotified("beszel:fx505:cpu");

    // Suppressed inside cooldown window, but other fingerprints & disabled cooldown allowed
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 15)).toBe(false);
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 0)).toBe(true);
    expect(store.shouldNotifyFingerprint("beszel:fx505:disk", 15)).toBe(true);

    // Still suppressed at 14m59s
    clock += 14 * 60_000 + 59_000;
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 15)).toBe(false);

    // Expires at exact 15m boundary
    clock += 1000;
    expect(store.shouldNotifyFingerprint("beszel:fx505:cpu", 15)).toBe(true);
    store.close();
  });

  test("resolves wiki host aliases and parses config options cleanly", () => {
    const cfg = loadConfig({
      NTFY_FLAP_COOLDOWN_MINUTES: "0",
      WIKI_HOST_ALIASES: "yeti=kpc,yeti-cachy=kpc,pi=rpi",
      PANIK_HUMAN_TOKEN: "secret-human",
    });
    expect(cfg.ntfyFlapCooldownMinutes).toBe(0);
    expect(cfg.wikiHostAliases).toEqual({
      yeti: "kpc",
      "yeti-cachy": "kpc",
      pi: "rpi",
    });
    expect(cfg.humanToken).toBe("secret-human");

    const defaultCfg = loadConfig({});
    expect(defaultCfg.ntfyFlapCooldownMinutes).toBe(15);
    expect(defaultCfg.wikiHostAliases).toEqual({});
    expect(defaultCfg.humanToken).toBe("");

    const store = new PanikStore(":memory:");
    const { card } = store.fileCard({
      title: "GPU fan curve drift",
      host: "yeti",
      kind: "hardware_os",
      severity: "p2",
    });
    const detail = store.getCard(card.id)!;
    const wiki = renderWikiIncident(detail, cfg.wikiHostAliases);
    expect(wiki.filename).toBe("kpc-gpu-fan-curve-drift.md");
    expect(wiki.markdown).toContain("machines: [kpc]");
    expect(wiki.markdown).toContain("Related: [[machines/kpc]], [[incidents]].");

    const prefixedResult = store.fileCard({
      title: "KPC Hisense HDMI-A-1 renders as 10% mini block",
      host: "yeti",
      kind: "hardware_os",
      severity: "p2",
    });
    const prefixedWiki = renderWikiIncident(
      store.getCard(prefixedResult.card.id)!,
      cfg.wikiHostAliases,
    );
    expect(prefixedWiki.filename).toBe("kpc-hisense-hdmi-a-1-renders-as-10-mini-block.md");
    store.close();
  });
});
