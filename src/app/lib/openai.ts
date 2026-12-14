import OpenAI from "openai";

let client: OpenAI | null = null;

export default function getOpenAIClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;

  // Keep scanning available when AI is not configured.
  if (!apiKey) {
    return null;
  }

  client ??= new OpenAI({
    apiKey,
    timeout: 20_000,
    maxRetries: 1,
  });

  return client;
}