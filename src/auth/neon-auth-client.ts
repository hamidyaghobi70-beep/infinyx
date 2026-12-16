import { createAuthClient } from "@neon/neon-js/auth";
import { z } from "zod";

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
});

const signUpSchema = credentialsSchema.extend({
  name: z.string().trim().min(1).max(100),
});

export interface RinovyxAuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

function safeUser(user: unknown): RinovyxAuthUser {
  const parsed = z.object({
    id: z.string().min(1),
    email: z.string().email(),
    name: z.string(),
  }).parse(user);

  return Object.freeze({
    id: parsed.id,
    email: parsed.email,
    name: parsed.name,
  });
}

/**
 * Browser-side Neon Managed Better Auth client.
 *
 * Pass the public Auth URL for the active Neon branch. Never pass a database
 * connection string, server key, or password through configuration.
 */
export function createRinovyxAuth(authUrl: string) {
  const parsedUrl = z.string().url().parse(authUrl);
  const url = new URL(parsedUrl);

  if (url.protocol !== "https:" || !url.hostname.includes(".neonauth.")) {
    throw new TypeError("A valid HTTPS Neon Auth URL is required.");
  }

  const auth = createAuthClient(url.toString());

  return Object.freeze({
    async signUp(input: { email: string; password: string; name: string }) {
      const credentials = signUpSchema.parse(input);
      const result = await auth.signUp.email(credentials);
      return safeUser(result.data?.user);
    },

    async signIn(input: { email: string; password: string }) {
      const credentials = credentialsSchema.parse(input);
      const result = await auth.signIn.email(credentials);
      return safeUser(result.data?.user);
    },

    async getCurrentUser(): Promise<RinovyxAuthUser | null> {
      const result = await auth.getSession();
      const user = result.data?.user;
      return user ? safeUser(user) : null;
    },

    async signOut(): Promise<void> {
      await auth.signOut();
    },
  });
}
