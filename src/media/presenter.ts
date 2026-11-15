import { errorMessage } from "../core/redact.js";
import { ProviderError, type HttpFetch } from "./elevenlabs.js";

export const HEYGEN_BASE_URL = "https://api.heygen.com";
/**
 * Planning estimate only. HeyGen bills the API per second of output; the published third-party figures run from about
 * 5 cents (Avatar IV photo) to 6.67 cents (Avatar V, digital twin) a second, so the default is the higher one. The owner can override it.
 */
export const DEFAULT_HEYGEN_CENTS_PER_SECOND = 7;
/** HeyGen's simple upload takes up to 50 MB; a larger narration needs the direct-upload route, which is not built. */
export const HEYGEN_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 10_000;
const POLL_LIMIT_MS = 40 * 60_000;

export interface PresenterEstimate {
  durationSeconds: number;
  centsPerSecond: number;
  estimatedCents: number;
}

export interface PresenterClip {
  video: Uint8Array;
  /** The provider's own id for the render, kept so an interrupted call can be reconciled rather than repeated. */
  providerRef: string;
  durationSeconds?: number | undefined;
}

/** What a presenter provider has to do: turn the narration audio into a clip of the presenter speaking it, aligned from time zero. */
export interface PresenterProvider {
  readonly name: string;
  estimate(durationSeconds: number): PresenterEstimate;
  generate(input: { audio: Uint8Array; mediaType: string; durationSeconds: number }): Promise<PresenterClip>;
}

export interface HeyGenOptions {
  apiKey: string;
  /** The look (avatar) id of the owner's enrolled avatar: the presenter profile's providerAvatarId. */
  avatarId: string;
  fetch: HttpFetch;
  centsPerSecond?: number;
  /** Optional engine, for example "heygen-avatar-6"; omitted, HeyGen's default engine is used. */
  engine?: string;
  baseUrl?: string;
  sleep?: (milliseconds: number) => Promise<void>;
  env?: NodeJS.ProcessEnv;
}

export const estimatePresenter = (durationSeconds: number, centsPerSecond = DEFAULT_HEYGEN_CENTS_PER_SECOND): PresenterEstimate => ({
  durationSeconds,
  centsPerSecond,
  estimatedCents: Math.ceil(durationSeconds * centsPerSecond),
});

/** HeyGen answers `{ data: ... }`; some error bodies carry `error.message`. Read both without trusting either. */
const dataOf = (json: unknown): Record<string, unknown> => {
  const root = (json ?? {}) as Record<string, unknown>;
  return (root["data"] ?? root) as Record<string, unknown>;
};

/**
 * HeyGen presenter: uploads the narration (POST /v3/assets), creates an avatar video from the enrolled look and that audio
 * (POST /v3/videos, type "avatar", audio_asset_id), polls GET /v3/videos/{id} and downloads the finished MP4.
 */
export function heygenProvider(options: HeyGenOptions): PresenterProvider {
  const base = options.baseUrl ?? HEYGEN_BASE_URL;
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const call = async (method: string, route: string, init: { json?: unknown; form?: FormData }, beforeEffect: boolean): Promise<Record<string, unknown>> => {
    let response: Response;
    try {
      response = await options.fetch(`${base}${route}`, {
        method,
        headers: { "x-api-key": options.apiKey, accept: "application/json", ...(init.json === undefined ? {} : { "content-type": "application/json" }) },
        ...(init.json === undefined ? (init.form === undefined ? {} : { body: init.form }) : { body: JSON.stringify(init.json) }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (error) {
      throw new ProviderError(`HeyGen ${method} ${route} failed: ${errorMessage(error, options.env)}`, false);
    }
    if (!response.ok) {
      const body = errorMessage((await response.text().catch(() => "")).slice(0, 300), options.env);
      throw new ProviderError(`HeyGen answered ${response.status} for ${method} ${route}${body === "" ? "" : `: ${body}`}`, beforeEffect && [400, 401, 403, 404, 422].includes(response.status));
    }
    return dataOf(await response.json());
  };

  return {
    name: "heygen",
    estimate: (durationSeconds) => estimatePresenter(durationSeconds, options.centsPerSecond),
    async generate({ audio, mediaType, durationSeconds }) {
      if (audio.byteLength > HEYGEN_MAX_UPLOAD_BYTES) throw new ProviderError(`The narration is ${audio.byteLength} bytes; HeyGen's simple upload accepts at most ${HEYGEN_MAX_UPLOAD_BYTES}.`, true);
      const form = new FormData();
      form.append("file", new Blob([audio], { type: mediaType }), mediaType === "audio/mpeg" ? "narration.mp3" : "narration.wav");
      const uploaded = await call("POST", "/v3/assets", { form }, true);
      const assetId = uploaded["asset_id"] ?? uploaded["id"];
      if (typeof assetId !== "string" || assetId === "") throw new ProviderError("HeyGen's upload answer carried no asset_id.", false);

      const created = await call(
        "POST",
        "/v3/videos",
        {
          json: {
            type: "avatar",
            avatar_id: options.avatarId,
            audio_asset_id: assetId,
            aspect_ratio: "16:9",
            resolution: "1080p",
            title: "AI Course Studio presenter clip",
            ...(options.engine === undefined ? {} : { engine: { type: options.engine } }),
          },
        },
        true,
      );
      const videoId = created["video_id"];
      if (typeof videoId !== "string" || videoId === "") throw new ProviderError("HeyGen's create answer carried no video_id.", false);

      let waited = 0;
      for (;;) {
        const status = await call("GET", `/v3/videos/${encodeURIComponent(videoId)}`, {}, false);
        if (status["status"] === "completed" && typeof status["video_url"] === "string") {
          let file: Response;
          try {
            file = await options.fetch(status["video_url"]);
          } catch (error) {
            throw new ProviderError(`Downloading the finished clip ${videoId} failed: ${errorMessage(error, options.env)}`, false);
          }
          if (!file.ok) throw new ProviderError(`Downloading the finished clip ${videoId} answered ${file.status}.`, false);
          const reported = status["duration"];
          return { video: new Uint8Array(await file.arrayBuffer()), providerRef: videoId, durationSeconds: typeof reported === "number" ? reported : durationSeconds };
        }
        if (status["status"] === "failed" || status["status"] === "cancelled") {
          throw new ProviderError(`HeyGen video ${videoId} ${String(status["status"])}: ${errorMessage(String(status["failure_code"] ?? "no code"), options.env)} ${errorMessage(String(status["failure_message"] ?? ""), options.env)}`.trim(), false);
        }
        if (waited >= POLL_LIMIT_MS) throw new ProviderError(`HeyGen video ${videoId} was still rendering after ${POLL_LIMIT_MS / 60_000} minutes; check it on HeyGen before running again.`, false);
        await sleep(POLL_INTERVAL_MS);
        waited += POLL_INTERVAL_MS;
      }
    },
  };
}
