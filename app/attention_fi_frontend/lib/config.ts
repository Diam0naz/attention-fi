// Central app config. Override via NEXT_PUBLIC_* env vars in Vercel — no code
// change needed (e.g. set NEXT_PUBLIC_X_HANDLE once the X account is live).

/**
 * What the product calls itself on screen. One place, so a last change of name
 * is one line. The program, its accounts and the messages people have already
 * signed keep the old name (AttentionFi): changing those breaks what exists.
 */
export const APP_NAME = "Loudgap";

/** X/Twitter handle for the project (without the leading @). */
export const X_HANDLE = (process.env.NEXT_PUBLIC_X_HANDLE ?? "AttentionFai").replace(/^@/, "");

/** Profile URL for the "Follow" waitlist task. */
export const X_URL = `https://x.com/${X_HANDLE}`;
