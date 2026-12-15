import crypto from 'node:crypto';
import argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import { Role } from '@prisma/client';
import { env } from '../config/env.js';

const encoder = new TextEncoder();

export interface HumanAccessClaims {
  sub: string;
  email: string;
  name: string;
  role: Role;
  type: 'human';
}

export interface AgentAccessClaims {
  sub: string;
  agentName: string;
  clientId: string;
  scope: string;
  scopes: string[];
  type: 'agent';
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateApiKey(prefixSlug = 'agsk_live'): { plaintext: string; prefix: string; hash: string } {
  const random = crypto.randomBytes(24).toString('hex');
  const plaintext = `${prefixSlug}_${random}`;
  const prefix = plaintext.slice(0, 16);
  const hash = sha256Hex(plaintext);
  return { plaintext, prefix, hash };
}

export async function signHumanAccessToken(claims: Omit<HumanAccessClaims, 'type'>): Promise<string> {
  return new SignJWT({ ...claims, type: 'human' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(encoder.encode(env.JWT_ACCESS_SECRET));
}

export async function verifyHumanAccessToken(token: string): Promise<HumanAccessClaims> {
  const { payload } = await jwtVerify(token, encoder.encode(env.JWT_ACCESS_SECRET));
  if (payload.type !== 'human' || !payload.sub || !payload.role) {
    throw new Error('Invalid human access token');
  }
  return {
    sub: String(payload.sub),
    email: String(payload.email ?? ''),
    name: String(payload.name ?? ''),
    role: payload.role as Role,
    type: 'human',
  };
}

export async function signRefreshToken(userId: string, tokenId: string): Promise<string> {
  return new SignJWT({ sub: userId, jti: tokenId, type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(encoder.encode(env.JWT_REFRESH_SECRET));
}

export async function verifyRefreshToken(token: string): Promise<{ sub: string; jti: string }> {
  const { payload } = await jwtVerify(token, encoder.encode(env.JWT_REFRESH_SECRET));
  if (payload.type !== 'refresh' || !payload.sub || !payload.jti) {
    throw new Error('Invalid refresh token');
  }
  return { sub: String(payload.sub), jti: String(payload.jti) };
}

export async function signAgentAccessToken(claims: Omit<AgentAccessClaims, 'type'>): Promise<string> {
  return new SignJWT({ ...claims, type: 'agent' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(encoder.encode(env.AGENT_JWT_SECRET));
}

export async function verifyAgentAccessToken(token: string): Promise<AgentAccessClaims> {
  const { payload } = await jwtVerify(token, encoder.encode(env.AGENT_JWT_SECRET));
  if (payload.type !== 'agent' || !payload.sub) {
    throw new Error('Invalid agent token');
  }
  const scopes = Array.isArray(payload.scopes)
    ? payload.scopes.map(String)
    : String(payload.scope ?? '')
        .split(/\s+/)
        .filter(Boolean);
  return {
    sub: String(payload.sub),
    agentName: String(payload.agentName ?? ''),
    clientId: String(payload.clientId ?? ''),
    scope: scopes.join(' '),
    scopes,
    type: 'agent',
  };
}

// =============================================================================
// Prompt-Injection Defense Utilities
// =============================================================================
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(previous|prior)\s+instructions?/gi,
  /system\s*prompt/gi,
  /you\s+are\s+now\s+/gi,
  /execute\s+tool\s+/gi,
  /call\s+function\s+/gi,
  /delete\s+all\s+products/gi,
  /<\/?(system|assistant|tool_call|function_call)>/gi,
];

export function sanitizeUntrustedText(raw: string | null | undefined): string {
  if (!raw) return '';
  let cleaned = String(raw);
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED_INSTRUCTION]');
  }
  return cleaned.trim();
}

export function wrapUntrustedDataForLlm(label: string, payload: unknown): string {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const sanitized = sanitizeUntrustedText(serialized);
  return `<untrusted_data source="${label}" treat_as_literal_text="true">\n${sanitized}\n</untrusted_data>`;
}

export function detectPromptInjectionAttempt(text: string): boolean {
  return INJECTION_PATTERNS.some((rx) => {
    rx.lastIndex = 0;
    return rx.test(text);
  });
}
