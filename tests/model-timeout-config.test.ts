import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createOpenAICompatibleAdapter as createCheckinAdapter,
  ModelConfigurationError as CheckinConfigError,
  openAICompatibleConfigFromEnv as checkinConfigFromEnv,
} from "../src/tasks/checkin-extract/index.js";
import {
  createOpenAICompatibleAdapter as createDonationAdapter,
  ModelConfigurationError as DonationConfigError,
  openAICompatibleConfigFromEnv as donationConfigFromEnv,
} from "../src/tasks/donation-extract/index.js";
import {
  createOpenAICompatibleAdapter as createEventAdapter,
  ModelConfigurationError as EventConfigError,
  openAICompatibleConfigFromEnv as eventConfigFromEnv,
} from "../src/tasks/event-extract/index.js";
import {
  createOpenAICompatibleAdapter as createImpactAdapter,
  ModelConfigurationError as ImpactConfigError,
  openAICompatibleConfigFromEnv as impactConfigFromEnv,
} from "../src/tasks/impact-extract/index.js";
import {
  createOpenAICompatibleAdapter as createMatchAdapter,
  ModelConfigurationError as MatchConfigError,
  openAICompatibleConfigFromEnv as matchConfigFromEnv,
} from "../src/tasks/match-explain/index.js";
import {
  createOpenAICompatibleAdapter as createNeedAdapter,
  ModelConfigurationError as NeedConfigError,
  openAICompatibleConfigFromEnv as needConfigFromEnv,
} from "../src/tasks/need-interpret/index.js";
import {
  createOpenAICompatibleAdapter as createResourceAdapter,
  ModelConfigurationError as ResourceConfigError,
  openAICompatibleConfigFromEnv as resourceConfigFromEnv,
} from "../src/tasks/resource-extract/index.js";
import {
  createOpenAICompatibleAdapter as createRosterAdapter,
  ModelConfigurationError as RosterConfigError,
  openAICompatibleConfigFromEnv as rosterConfigFromEnv,
} from "../src/tasks/roster-extract/index.js";

type ConfigFromEnv = (
  env: Readonly<Record<string, string | undefined>>,
) => { timeoutMs?: number; baseUrl: string; model: string };

type AdapterFactory = (config: {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}) => { generate(request: unknown): Promise<unknown> };

const ADAPTERS: {
  name: string;
  configFromEnv: ConfigFromEnv;
  ConfigError: new (message?: string) => Error;
  createAdapter: AdapterFactory;
}[] = [
  {
    name: "resource.extract.v1",
    configFromEnv: resourceConfigFromEnv,
    ConfigError: ResourceConfigError,
    createAdapter: createResourceAdapter,
  },
  {
    name: "event.extract.v1",
    configFromEnv: eventConfigFromEnv,
    ConfigError: EventConfigError,
    createAdapter: createEventAdapter,
  },
  {
    name: "roster.extract.v1",
    configFromEnv: rosterConfigFromEnv,
    ConfigError: RosterConfigError,
    createAdapter: createRosterAdapter,
  },
  {
    name: "impact.extract.v1",
    configFromEnv: impactConfigFromEnv,
    ConfigError: ImpactConfigError,
    createAdapter: createImpactAdapter,
  },
  {
    name: "match.explain.v1",
    configFromEnv: matchConfigFromEnv,
    ConfigError: MatchConfigError,
    createAdapter: createMatchAdapter,
  },
  {
    name: "need.interpret.v1",
    configFromEnv: needConfigFromEnv,
    ConfigError: NeedConfigError,
    createAdapter: createNeedAdapter,
  },
  {
    name: "donation.extract.v1",
    configFromEnv: donationConfigFromEnv,
    ConfigError: DonationConfigError,
    createAdapter: createDonationAdapter,
  },
  {
    name: "checkin.extract.v1",
    configFromEnv: checkinConfigFromEnv,
    ConfigError: CheckinConfigError,
    createAdapter: createCheckinAdapter,
  },
];

const BASE_ENV = {
  SUZI_MODEL_BASE_URL: "http://127.0.0.1:8080/v1",
  SUZI_MODEL_ID: "phi",
};

const DUMMY_REQUEST = {
  messages: [{ role: "user", content: "extract" }],
  response_format: { name: "task", schema: { type: "object" } },
  generation: { temperature: 0, max_output_tokens: 16 },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("SUZI_MODEL_TIMEOUT_MS parsing (SUZI#48)", () => {
  it.each(ADAPTERS)("$name leaves timeout unset so the adapter keeps the 120s default", ({ configFromEnv }) => {
    expect(configFromEnv(BASE_ENV)).toEqual({
      baseUrl: BASE_ENV.SUZI_MODEL_BASE_URL,
      model: BASE_ENV.SUZI_MODEL_ID,
    });
    expect(configFromEnv({ ...BASE_ENV, SUZI_MODEL_TIMEOUT_MS: "   " })).toEqual({
      baseUrl: BASE_ENV.SUZI_MODEL_BASE_URL,
      model: BASE_ENV.SUZI_MODEL_ID,
    });
  });

  it.each(ADAPTERS)("$name accepts a trimmed positive timer-compatible timeout", ({ configFromEnv }) => {
    expect(configFromEnv({ ...BASE_ENV, SUZI_MODEL_TIMEOUT_MS: " 900000 " })).toEqual({
      baseUrl: BASE_ENV.SUZI_MODEL_BASE_URL,
      model: BASE_ENV.SUZI_MODEL_ID,
      timeoutMs: 900_000,
    });
    expect(configFromEnv({ ...BASE_ENV, SUZI_MODEL_TIMEOUT_MS: "2147483647" }).timeoutMs).toBe(
      2_147_483_647,
    );
  });

  it.each(ADAPTERS)("$name rejects timeouts that cannot arm a timer", ({ configFromEnv, ConfigError }) => {
    for (const raw of ["0", "-1", "1.5", "abc", "2147483648", "9007199254740993"]) {
      expect(
        () => configFromEnv({ ...BASE_ENV, SUZI_MODEL_TIMEOUT_MS: raw }),
        raw,
      ).toThrow(ConfigError);
    }
  });
});

describe("adapter request timeout (SUZI#48)", () => {
  it.each(ADAPTERS)("$name aborts a hung model request when the configured timeout elapses", async ({
    createAdapter,
  }) => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchImpl = (async (_url, init) => {
      const signal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }) as typeof fetch;

    const adapter = createAdapter({
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "phi",
      timeoutMs: 50,
      fetchImpl,
    });
    const pending = adapter.generate(DUMMY_REQUEST);
    const rejected = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(49);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(aborted).toBe(true);
  });

  it("resource.extract.v1 keeps the 120s default when timeoutMs is omitted", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchImpl = (async (_url, init) => {
      const signal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted = true;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }) as typeof fetch;

    const adapter = createResourceAdapter({
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "phi",
      fetchImpl,
    });
    const pending = adapter.generate(DUMMY_REQUEST);
    const rejected = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(119_999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(aborted).toBe(true);
  });
});
