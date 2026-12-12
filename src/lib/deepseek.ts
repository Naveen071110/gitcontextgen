import OpenAI from 'openai';

if (typeof window !== 'undefined') {
  throw new Error('Security boundary: DeepSeek AI client must only be imported on the server.');
}

/**
 * AI Client Integration (Server-only)
 * Endpoint: https://api.deepseek.com
 * Model: deepseek-chat
 * Authentication: DEEPSEEK_API_KEY only
 */
export const deepseek = new OpenAI({
  baseURL: 'https://api.deepseek.com',
  apiKey: process.env.DEEPSEEK_API_KEY || 'dummy-key-for-sdk-init',
  timeout: 15000,
  maxRetries: 1,
});
