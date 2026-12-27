// Reading requests and answering with errors, shared by every endpoint.

// Thrown by an endpoint to answer with an error instead of a result.
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
  }
}

export function requiredParam(params: URLSearchParams, name: string): string {
  const value = params.get(name);
  if (value === null) throw new HttpError(422, `Missing parameter: ${name}`);
  return value;
}

// A whole number from 0 up, or null when the parameter is absent.
export function countParam(params: URLSearchParams, name: string): number | null {
  const text = params.get(name);
  if (text === null) return null;
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value)) {
    throw new HttpError(422, `${name} must be a whole number, 0 or more`);
  }
  return value;
}

// The parameter as one of the options, or the fallback when it is absent.
export function choiceParam<T extends string>(
  params: URLSearchParams,
  name: string,
  options: readonly T[],
  fallback: T,
): T {
  const value = params.get(name);
  return value === null ? fallback : oneOf(value, name, options);
}

export function oneOf<T extends string>(value: string, name: string, options: readonly T[]): T {
  const option = options.find((candidate) => candidate === value);
  if (option === undefined) {
    throw new HttpError(422, `${name} must be one of: ${options.join(", ")}`);
  }
  return option;
}
