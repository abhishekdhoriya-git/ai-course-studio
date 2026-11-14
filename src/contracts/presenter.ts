import { z } from "zod";
import { Id, IsoTimestamp, Text } from "./common.js";

export const PRESENTER_PROFILE_VERSION = "presenter-profile.v1";

const EnrollmentState = z.enum(["not-enrolled", "enrollment-submitted", "ready", "failed"]);

const IdentityVerification = z.strictObject({
  state: z.enum(["not-started", "pending-provider", "verified", "rejected"]),
  verifiedAt: IsoTimestamp.optional(),
  /** Reference issued by the provider's own verification flow. It is never an owner-typed assertion. */
  providerReference: Text(200).optional(),
});

/**
 * The owner-clone presenter. The schema makes it impossible to describe a "ready" appearance or voice
 * without a provider-issued identifier and a provider-verified identity, so identity verification
 * cannot be bypassed by editing a status field alone.
 */
export const PresenterProfileSchema = z
  .strictObject({
    schemaVersion: z.literal(PRESENTER_PROFILE_VERSION),
    presenterId: Id,
    displayName: Text(120),
    identityVerification: IdentityVerification,
    appearance: z.strictObject({
      provider: z.literal("heygen"),
      state: EnrollmentState,
      providerAvatarId: Text(200).optional(),
    }),
    voice: z.strictObject({
      provider: z.enum(["heygen-native", "elevenlabs"]),
      state: EnrollmentState,
      providerVoiceId: Text(200).optional(),
    }),
  })
  .superRefine((profile, ctx) => {
    const identity = profile.identityVerification;
    if (identity.state === "verified" && (identity.verifiedAt === undefined || identity.providerReference === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "a verified identity needs verifiedAt and the provider's verification reference",
        path: ["identityVerification", "state"],
      });
    }

    const parts = [
      { name: "appearance", state: profile.appearance.state, id: profile.appearance.providerAvatarId, idField: "providerAvatarId" },
      { name: "voice", state: profile.voice.state, id: profile.voice.providerVoiceId, idField: "providerVoiceId" },
    ] as const;
    for (const part of parts) {
      if (part.state === "ready" && part.id === undefined) {
        ctx.addIssue({ code: "custom", message: `a ready ${part.name} needs ${part.idField}`, path: [part.name, part.idField] });
      }
      if (part.state === "ready" && identity.state !== "verified") {
        ctx.addIssue({
          code: "custom",
          message: `${part.name} cannot be ready until the provider has verified the owner's identity`,
          path: [part.name, "state"],
        });
      }
      if (part.state === "not-enrolled" && part.id !== undefined) {
        ctx.addIssue({ code: "custom", message: `a not-enrolled ${part.name} must not carry ${part.idField}`, path: [part.name, part.idField] });
      }
    }
  });

export type PresenterProfile = z.infer<typeof PresenterProfileSchema>;
