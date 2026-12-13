// Domain errors. Messages never include the email or password: callers may log them.

export abstract class DomainError extends Error {
  override name = this.constructor.name;
}

export class InvalidEmailError extends DomainError {
  constructor() {
    super('Email address is not valid');
  }
}

export class EmailAlreadyExistsError extends DomainError {
  constructor() {
    super('A client with this email already exists');
  }
}

export class ClientNotFoundError extends DomainError {
  constructor() {
    super('Client not found');
  }
}

export class PasswordPolicyError extends DomainError {
  constructor(readonly violations: readonly string[]) {
    super(`Password does not meet policy: ${violations.join(', ')}`);
  }
}
