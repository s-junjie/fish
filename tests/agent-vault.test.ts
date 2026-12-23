import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { getStrings } from "../src/plugins/agent/i18n";
import { streamChatCompletion } from "../src/plugins/agent/transport/adapters";
import { fetchAvailableModels } from "../src/plugins/agent/transport/models";
import {
  changeApiPassphrase,
  defaultByokConfig,
  disableApiPassphrase,
  enableApiPassphrase,
  getVaultStatus,
  listProfiles,
  loadByokConfig,
  loadRunLogs,
  lockApiVault,
  removeProfileFromConfig,
  resetApiVault,
  saveByokConfig,
  saveRunLog,
  unlockApiVault,
  upsertProfileInConfig,
  type ByokConfig,
  type ProviderProfile
} from "../src/plugins/agent/storage";

type RequestLike<T = unknown> = {
  result?: T;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
};

class FakeStore {
  records = new Map<string, unknown>();
  constructor(public keyPath: string) {}
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: unknown = null;
  private pending = 0;
  private finished = false;

  constructor(private db: FakeDatabase) {}

  objectStore(name: string) {
    const store = this.db.requireStore(name);
    return {
      get: (key: string) =>
        this.op(() => {
          const value = store.records.get(key);
          return value === undefined ? undefined : structuredClone(value);
        }),
      getAll: () => this.op(() => [...store.records.values()].map((v) => structuredClone(v))),
      put: (value: Record<string, unknown>) =>
        this.op(() => {
          const key = String(value[store.keyPath]);
          store.records.set(key, structuredClone(value));
        }),
      delete: (key: string) =>
        this.op(() => {
          store.records.delete(key);
        })
    };
  }

  private op<T>(fn: () => T): RequestLike<T> {
    const req: RequestLike<T> = { error: null, onsuccess: null, onerror: null };
    this.pending += 1;
    setTimeout(() => {
      try {
        req.result = fn();
        this.pending -= 1;
        req.onsuccess?.();
        this.maybeComplete();
      } catch (err) {
        this.error = err;
        req.error = err;
        this.pending -= 1;
        req.onerror?.();
        this.finished = true;
        this.onerror?.();
      }
    }, 0);
    return req;
  }

  private maybeComplete(): void {
    if (this.finished || this.pending > 0) return;
    this.finished = true;
    setTimeout(() => this.oncomplete?.(), 0);
  }
}

class FakeDatabase {
  stores = new Map<string, FakeStore>();
  objectStoreNames = { contains: (name: string) => this.stores.has(name) };

  createObjectStore(name: string, opts: { keyPath: string }): FakeStore {
    const store = new FakeStore(opts.keyPath);
    this.stores.set(name, store);
    return store;
  }

  transaction(names: string | string[]): FakeTransaction {
    const list = Array.isArray(names) ? names : [names];
    for (const name of list) this.requireStore(name);
    return new FakeTransaction(this);
  }

  requireStore(name: string): FakeStore {
    const store = this.stores.get(name);
    if (!store) throw new Error(`missing object store ${name}`);
    return store;
  }

  rawRecords(storeName: string): Array<Record<string, unknown>> {
    return [...this.requireStore(storeName).records.values()] as Array<Record<string, unknown>>;
  }

  putRaw(storeName: string, value: Record<string, unknown>): void {
    const store = this.requireStore(storeName);
    store.records.set(String(value[store.keyPath]), structuredClone(value));
  }
}

const originalIndexedDB = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
let db: FakeDatabase;

function installFakeIndexedDB(): FakeDatabase {
  const database = new FakeDatabase();
  const factory = {
    open() {
      const req: RequestLike<FakeDatabase> = { error: null, onsuccess: null, onerror: null };
      setTimeout(() => {
        req.result = database;
        try {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        } catch (err) {
          req.error = err;
          req.onerror?.();
        }
      }, 0);
      return req;
    }
  };
  (globalThis as unknown as { indexedDB?: unknown }).indexedDB = factory;
  return database;
}

function configWithKey(apiKey: string): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey,
    model: "gpt-4o",
    modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true, contextWindow: 128_000 }],
    modelsFetchedAt: 1
  };
}

function secondProfile(apiKey: string): ProviderProfile {
  return {
    profileId: "p_second",
    label: "Second",
    provider: "deepseek",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey,
    model: "deepseek-chat",
    modelsCache: [{ id: "deepseek-chat", label: "DeepSeek Chat", vision: false }],
    modelsFetchedAt: 2
  };
}

function sse(lines: string[]): Response {
  return new Response(lines.map((line) => `data: ${line}\n\n`).join("") + "data: [DONE]\n\n", {
    status: 200,
    headers: { "Content-Type": "text/event-stream" }
  });
}

beforeEach(async () => {
  db = installFakeIndexedDB();
  await resetApiVault();
});

afterEach(() => {
  if (originalIndexedDB === undefined) {
    delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  } else {
    (globalThis as unknown as { indexedDB?: unknown }).indexedDB = originalIndexedDB;
  }
});

describe("API key vault", () => {
  it("encrypts device-mode keys before persistence and restores them on load", async () => {
    const secret = "sk-device-sentinel-123";
    await saveByokConfig(configWithKey(secret));

    const configRecord = db.rawRecords("config").find((r) => r.id === "byok");
    expect(configRecord).toBeTruthy();
    expect(JSON.stringify(configRecord)).not.toContain(secret);
    expect(configRecord?.apiKey).toBe("");
    const storedProfiles = configRecord?.profiles as Array<Record<string, unknown>>;
    expect(storedProfiles[0]?.apiKey).toBe("");
    expect(storedProfiles[0]?.apiKeyStored).toBeUndefined();
    expect(storedProfiles[0]?.apiKeyCleared).toBeUndefined();

    const secretRecords = db.rawRecords("secrets");
    expect(secretRecords).toHaveLength(1);
    expect(JSON.stringify(secretRecords)).not.toContain(secret);
    expect(typeof secretRecords[0].iv).toBe("string");
    expect(typeof secretRecords[0].ct).toBe("string");

    const vaultRecords = db.rawRecords("vault");
    expect(vaultRecords).toHaveLength(1);
    expect(vaultRecords[0].id).toBe("deviceKey");
    expect(vaultRecords[0].key).toBeTruthy();

    const status = await getVaultStatus();
    expect(status.mode).toBe("device");
    expect(status.locked).toBe(false);

    const loaded = await loadByokConfig();
    expect(loaded.apiKey).toBe(secret);
    expect(listProfiles(loaded)[0].apiKey).toBe(secret);
    expect(listProfiles(loaded)[0].apiKeyStored).toBe(true);
  });

  it("migrates a legacy plaintext key into the vault and strips the stored copy", async () => {
    const secret = "sk-legacy-sentinel-456";
    db.putRaw("config", {
      id: "byok",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: secret,
      model: "gpt-4o",
      modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }],
      modelsFetchedAt: 1
    });

    const migrated = await loadByokConfig();
    expect(migrated.apiKey).toBe(secret);
    expect(listProfiles(migrated)[0].apiKeyStored).toBe(true);

    const storedConfig = db.rawRecords("config").find((r) => r.id === "byok");
    expect(JSON.stringify(storedConfig)).not.toContain(secret);
    expect(db.rawRecords("secrets")).toHaveLength(1);
    expect(JSON.stringify(db.rawRecords("secrets"))).not.toContain(secret);

    const reloaded = await loadByokConfig();
    expect(reloaded.apiKey).toBe(secret);
  });

  it("locks passphrase-protected keys, rejects wrong phrases, and supports change and removal", async () => {
    const first = "sk-first-789";
    const second = "sk-second-789";
    await saveByokConfig(upsertProfileInConfig(configWithKey(first), secondProfile(second), true));
    const beforeSecret = db.rawRecords("secrets").find((r) => r.profileId === "default");
    expect(beforeSecret).toBeTruthy();

    const shortResult = await enableApiPassphrase("short");
    expect(shortResult).toBe("too_short");

    const passphrase = "correct horse battery";
    expect(await enableApiPassphrase(passphrase)).toBeNull();
    const passphraseRecord = db.rawRecords("vault").find((r) => r.id === "passphrase");
    expect(passphraseRecord).toBeTruthy();
    expect(JSON.stringify(passphraseRecord)).not.toContain(passphrase);
    expect(passphraseRecord?.iterations).toBe(600_000);
    expect(db.rawRecords("vault").find((r) => r.id === "deviceKey")).toBeUndefined();

    const afterSecret = db.rawRecords("secrets").find((r) => r.profileId === "default");
    expect(afterSecret?.ct).not.toBe(beforeSecret?.ct);
    expect(JSON.stringify(db.rawRecords("secrets"))).not.toContain(first);

    let status = await getVaultStatus();
    expect(status.mode).toBe("passphrase");
    expect(status.locked).toBe(false);

    lockApiVault();
    status = await getVaultStatus();
    expect(status.locked).toBe(true);
    const lockedConfig = await loadByokConfig();
    expect(lockedConfig.apiKey).toBe("");
    expect(listProfiles(lockedConfig).every((p) => !p.apiKey && p.apiKeyStored)).toBe(true);

    expect(await unlockApiVault("wrong phrase!!")).toBe(false);
    expect((await getVaultStatus()).locked).toBe(true);
    expect(await unlockApiVault(passphrase)).toBe(true);
    const unlocked = await loadByokConfig();
    expect(unlocked.apiKey).toBe(second);
    expect(listProfiles(unlocked).find((p) => p.profileId === "default")?.apiKey).toBe(first);
    expect(listProfiles(unlocked).find((p) => p.profileId === "p_second")?.apiKey).toBe(second);
    expect(listProfiles(unlocked).find((p) => p.profileId === "p_second")?.modelsCache[0]?.id).toBe("deepseek-chat");

    expect(await disableApiPassphrase("wrong phrase!!")).toBe("wrong");
    lockApiVault();
    expect(await unlockApiVault(passphrase)).toBe(true);
    expect(await disableApiPassphrase(passphrase)).toBeNull();
    status = await getVaultStatus();
    expect(status.mode).toBe("device");
    expect(status.locked).toBe(false);
    expect(db.rawRecords("vault").find((r) => r.id === "passphrase")).toBeUndefined();
    expect(db.rawRecords("vault").find((r) => r.id === "deviceKey")).toBeTruthy();
    const afterDisable = await loadByokConfig();
    expect(afterDisable.apiKey).toBe(second);
    expect(listProfiles(afterDisable).find((p) => p.profileId === "default")?.apiKey).toBe(first);
    expect(listProfiles(afterDisable).find((p) => p.profileId === "p_second")?.apiKey).toBe(second);
  });

  it("changes the passphrase and rejects the retired phrase", async () => {
    const secret = "sk-change-sentinel";
    await saveByokConfig(configWithKey(secret));
    const oldPhrase = "first secret phrase";
    const newPhrase = "second secret phrase";
    expect(await enableApiPassphrase(oldPhrase)).toBeNull();
    expect(await enableApiPassphrase(oldPhrase)).toBe("failed");
    expect(await changeApiPassphrase("wrong phrase!!", newPhrase)).toBe("wrong");
    expect(await changeApiPassphrase(oldPhrase, "short")).toBe("too_short");
    expect(await changeApiPassphrase(oldPhrase, newPhrase)).toBeNull();
    lockApiVault();
    expect(await unlockApiVault(oldPhrase)).toBe(false);
    expect(await unlockApiVault(newPhrase)).toBe(true);
    const loaded = await loadByokConfig();
    expect(loaded.apiKey).toBe(secret);
  });

  it("drops a stored key when a profile moves to another provider or endpoint", async () => {
    const secret = "sk-move-sentinel-012";
    await saveByokConfig(configWithKey(secret));

    const loaded = await loadByokConfig();
    const profile = listProfiles(loaded)[0];
    expect(profile.apiKey).toBe(secret);

    const sameEndpoint = upsertProfileInConfig(
      loaded,
      { ...profile, baseUrl: "https://api.openai.com/v1/", apiKey: "" },
      true
    );
    await saveByokConfig(sameEndpoint);
    expect((await loadByokConfig()).apiKey).toBe(secret);

    const newProvider = upsertProfileInConfig(
      await loadByokConfig(),
      {
        ...listProfiles(await loadByokConfig())[0],
        provider: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        apiKey: "",
        apiKeyStored: false,
        apiKeyCleared: false
      },
      true
    );
    await saveByokConfig(newProvider);
    expect(db.rawRecords("secrets")).toHaveLength(0);
    expect((await loadByokConfig()).apiKey).toBe("");

    await saveByokConfig(configWithKey(secret));
    const movedEndpoint = upsertProfileInConfig(
      await loadByokConfig(),
      {
        ...listProfiles(await loadByokConfig())[0],
        baseUrl: "https://elsewhere.example/v1",
        apiKey: "",
        apiKeyStored: false,
        apiKeyCleared: false
      },
      true
    );
    await saveByokConfig(movedEndpoint);
    expect(db.rawRecords("secrets")).toHaveLength(0);
    expect((await loadByokConfig()).apiKey).toBe("");
  });

  it("clears or deletes secrets when a key is cleared or a profile is removed, and reset keeps profile metadata", async () => {
    const first = "sk-clear-first";
    const both = upsertProfileInConfig(configWithKey(first), secondProfile("sk-clear-second"), true);
    await saveByokConfig(both);

    const clearedProfile = listProfiles(both).find((p) => p.profileId === "default");
    expect(clearedProfile).toBeTruthy();
    const withCleared = upsertProfileInConfig(
      both,
      { ...(clearedProfile as ProviderProfile), apiKey: "", apiKeyStored: false, apiKeyCleared: true },
      false
    );
    await saveByokConfig(withCleared);
    expect(db.rawRecords("secrets").map((r) => r.profileId)).toEqual(["p_second"]);
    const afterClear = await loadByokConfig();
    expect(listProfiles(afterClear).find((p) => p.profileId === "default")?.apiKey).toBe("");

    const withoutSecond = removeProfileFromConfig(withCleared, "p_second");
    await saveByokConfig(withoutSecond);
    expect(db.rawRecords("secrets")).toHaveLength(0);

    await saveByokConfig(configWithKey("sk-reset-key"));
    expect(db.rawRecords("secrets")).toHaveLength(1);
    await resetApiVault();
    expect(db.rawRecords("secrets")).toHaveLength(0);
    const afterReset = await loadByokConfig();
    const profiles = listProfiles(afterReset);
    expect(profiles).toHaveLength(1);
    expect(profiles[0].apiKey).toBe("");
    expect(profiles[0].apiKeyStored).toBeUndefined();
    expect(profiles[0].model).toBe("gpt-4o");
    expect(profiles[0].provider).toBe("openai");
  });

  it("sends the Gemini key in a header and never in the request URL", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes(":streamGenerateContent")) {
        return new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;
    try {
      const key = "AIza-sentinel-key";
      await streamChatCompletion(
        {
          provider: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta",
          apiKey: key,
          model: "gemini-2.0-flash",
          systemPrompt: "sys",
          tools: [],
          messages: [{ role: "user", content: "hi" }]
        },
        () => {}
      );
      await fetchAvailableModels({
        provider: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: key
      });
      expect(calls).toHaveLength(2);
      for (const call of calls) {
        expect(call.url).not.toContain(key);
        expect(call.url).not.toContain("key=");
        const headers = call.init?.headers as Record<string, string>;
        expect(headers["x-goog-api-key"]).toBe(key);
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("keeps the API key out of run logs and stored log exports", async () => {
    const secret = "sk-log-sentinel-000";
    const doc = createEmptyDocument();
    doc.pages = [
      {
        id: "page_1",
        name: "Home",
        canvas: { width: 1200, height: 800, unit: "px", background: { type: "solid", color: "#ffffff" } },
        children: []
      }
    ] as unknown as typeof doc.pages;
    doc.activePageId = "page_1";
    const host = {
      ui: {
        Button: (() => null) as never,
        SegmentedControl: (() => null) as never,
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef: { current: doc },
      primarySelected: null,
      commitSnapshot: () => {},
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 })
    } as PluginHostContext;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      sse([JSON.stringify({ choices: [{ delta: { content: "Done." } }] })])) as typeof fetch;
    try {
      const result = await runAgentTurn({
        host,
        config: configWithKey(secret),
        strings: getStrings("en"),
        fileId: "vault-log-test",
        transcript: undefined,
        userPrompt: "Hello",
        selectedIds: new Set(),
        signal: new AbortController().signal,
        onUpdate: () => {}
      });
      expect(result.error).toBeUndefined();
      expect(JSON.stringify(result.runLog)).not.toContain(secret);
      await saveRunLog(result.runLog);
      const logs = await loadRunLogs();
      expect(JSON.stringify(logs)).not.toContain(secret);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
