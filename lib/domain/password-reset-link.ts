const PHONE_ACCOUNT_EMAIL_SUFFIX = "@phone.talkinu.invalid";
const RESET_PAGE = /^\/(fa|en)\/reset-password$/;
const RESET_API_PATH =
  /^\/api\/auth\/reset-password\/[A-Za-z0-9_-]{8,128}$/;

export function isDeliverableAccountEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return false;
  }

  return !normalized.endsWith(PHONE_ACCOUNT_EMAIL_SUFFIX);
}

export function isPasswordResetDeliveryUrl(
  url: string,
  appOrigin: string,
): boolean {
  let delivery: URL;
  let app: URL;

  try {
    delivery = new URL(url);
    app = new URL(appOrigin);
  } catch {
    return false;
  }

  if (delivery.origin !== app.origin) {
    return false;
  }

  if (delivery.protocol !== "https:" && delivery.hostname !== "localhost") {
    return false;
  }

  if (!RESET_API_PATH.test(delivery.pathname)) {
    return false;
  }

  const callbackURL = delivery.searchParams.get("callbackURL");
  if (!callbackURL || delivery.searchParams.size !== 1) {
    return false;
  }

  return RESET_PAGE.test(callbackURL);
}
