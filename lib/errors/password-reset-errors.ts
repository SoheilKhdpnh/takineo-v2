export class PasswordResetNotConfiguredError extends Error {
  constructor() {
    super("Gmail password reset is not configured.");
    this.name = "PasswordResetNotConfiguredError";
  }
}

export class PasswordResetDeliveryError extends Error {
  constructor() {
    super("Gmail could not send the password reset email.");
    this.name = "PasswordResetDeliveryError";
  }
}

export class PasswordResetLinkRejectedError extends Error {
  constructor() {
    super("The password reset link is not allowed.");
    this.name = "PasswordResetLinkRejectedError";
  }
}
