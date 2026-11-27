import type { LinkType } from "@weer/common";

export type TTables =
  | "users"
  | "urls"
  | "ultra_codes"
  | "sessions"
  | "digit_codes"
  | "usernames"
  | "views"
  | "rate_limits"
  | "tokens"
  | "email_codes"
  | "email_rate_limits"
  | "login_rate_limits"
  | "payments"
  | "api_keys"
  | "ai_audit_log";

export interface IUser {
  id: number;
  google_id?: string;
  username?: string;
  email?: string;
  name?: string;
  password?: string;
  verified?: boolean;
  link_credits?: number;
  token_code?: string | null;
  token_date?: Date | null;
  updated_at: Date;
  created_at: Date;
}

export interface IRateLimit {
  ip_address: string;
  burst_count: number;
  burst_reset_at: Date;
}

export interface IEmailRateLimit {
  email: string;
  burst_count: number;
  burst_reset_at: Date;
}

export interface ILoginRateLimit {
  email: string;
  burst_count: number;
  burst_reset_at: Date;
}

export interface IToken {
  id: string;
  user_id: number;
  expires_at: Date;
  created_at: Date;
}

export interface IEmailCode {
  id: number;
  email: string;
  code: number;
  attempts: number;
  expires_at: Date;
  created_at: Date;
}

export interface IPayment {
  id: number;
  paddle_id: string;
  transaction_id: string;
  user_id: number;
  credits: number;
  amount: string; // BIGINT, which pg gives as a string
  currency: string;
  created_at: Date;
}

export interface IUsername {
  id: number;
  user_id: number;
  username: string;
  active: boolean;
  expires_at?: Date;
  created_at: Date;
}

export interface IUrl {
  id: number;
  real_url: string;
  shortened_url_id: string;
  qr_code_id: string;
  user_id?: number;
  session_id?: number;
  link_type: LinkType;
  updated_at: Date;
  created_at: Date;
}

export interface IUltraCode {
  id: number;
  code: string;
  url_id?: number;
  expires_at?: Date;
  assigned_at: Date;
}

export interface IDigitCode {
  id: number;
  code: string;
  code_length: number;
  url_id?: number;
  expires_at?: Date;
  assigned_at?: Date;
}

export interface IView {
  id: number;
  url_id: number;
  user_agent: string;
  referrer: string;
  link_type?: LinkType;
  via_qr?: boolean;
  ip_address?: string;
  country?: string;
  city?: string;
  visitor_hash: Buffer;
  created_at: Date;
}

export interface ISession {
  id: number;
  session_token: string;
  data: object;
  created_at: Date;
  last_active: Date;
  expires_at: Date;
}

export interface IApiKey {
  id: number;
  user_id: number;
  name: string;
  key_hash: string | null;
  key_prefix: string;
  scopes: string[];
  client_id: string | null;
  redirect_uri: string | null;
  code_hash: string | null;
  code_challenge: string | null;
  code_expires_at: Date | null;
  refresh_hash: string | null;
  expires_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

export interface IAiAuditLog {
  id: string; // BIGSERIAL, which pg gives as a string
  user_id: number;
  api_key_id: number | null;
  client: string | null;
  tool: string;
  arguments: Record<string, unknown>;
  is_error: boolean;
  result: string;
  duration_ms: number;
  created_at: Date;
}
