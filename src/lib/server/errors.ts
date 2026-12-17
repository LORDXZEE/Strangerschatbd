/** Typed API error carrying an HTTP status and a user-safe message. */

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function badRequest(message: string): ApiError {
  return new ApiError(400, message);
}

export function unauthorized(message = "This session is not authorized."): ApiError {
  return new ApiError(401, message);
}

export function notFound(message = "That room is no longer available."): ApiError {
  return new ApiError(404, message);
}

export function conflict(message = "Someone got there first. Please try again."): ApiError {
  return new ApiError(409, message);
}

export function banned(message: string): ApiError {
  return new ApiError(423, message);
}

export function rateLimited(message = "You are going too fast. Please wait a moment."): ApiError {
  return new ApiError(429, message);
}

export function unavailable(message = "A temporary service issue occurred. Please try again in a moment."): ApiError {
  return new ApiError(503, message);
}
