export function completionTokenLimit(baseUrl: string, limit: number) {
  try {
    if (new URL(baseUrl).origin === "https://api.openai.com") {
      return { max_completion_tokens: limit };
    }
  } catch {
    // Existing custom endpoints keep the standard gateway field.
  }
  return { max_tokens: limit };
}
