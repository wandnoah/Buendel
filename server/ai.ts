import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { buildPrompt, checkSources, noteQuery, usesNotes, type AiRequest } from '../src/ai/prompts.ts';
import type { Excerpt } from '../src/ai/vault.ts';
import { HttpError } from './errors.ts';
import type { Vault } from './vault.ts';

const ANSWERS: Record<AiRequest['task'], z.ZodType> = {
  suggest: z.object({ suggestions: z.array(z.string()), sources: z.array(z.string()) }),
  summary: z.object({ summary: z.string() }),
  notes: z.object({
    company: z.string(),
    agreements: z.array(z.string()),
    tasks: z.array(z.object({ text: z.string(), due: z.string() })),
  }),
  draft: z.object({ reply: z.string(), context: z.string(), sources: z.array(z.string()) }),
};

let client: Anthropic | undefined;

export async function askClaude(input: AiRequest, notes: Excerpt[], signal?: AbortSignal): Promise<unknown> {
  try {
    client ??= new Anthropic();
    const response = await client.beta.messages.create(
      {
        model: 'claude-opus-5-6',
        max_tokens: 4000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          effort: 'low',
          format: zodOutputFormat(ANSWERS[input.task]),
        },
        messages: [{ role: 'user', content: buildPrompt(input, notes) }],
      },
      { signal },
    );
    if (response.stop_reason !== 'end_turn') throw new HttpError(502, `Keine Antwort: ${response.stop_reason}`);
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return ANSWERS[input.task].parse(JSON.parse(text));
  } catch (e) {
    if (e instanceof HttpError || signal?.aborted) throw e;
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Zu viele Anfragen');
    console.error('KI-Anfrage fehlgeschlagen:', e instanceof Error ? e.message : e);
    throw new HttpError(e instanceof Anthropic.AuthenticationError ? 503 : 502, 'KI nicht erreichbar');
  }
}

export type Ask = (input: AiRequest, signal?: AbortSignal) => Promise<unknown>;

/** Reicht die KI-Anfrage weiter und legt passende Obsidian-Notizen dazu. */
export const createAsk = (vault: Vault | null, ai: typeof askClaude = askClaude): Ask => async (input, signal) => {
  let notes: Excerpt[] = [];
  if (vault && usesNotes(input.task)) {
    // Ohne Notizen ist eine Antwort immer noch besser als keine
    notes = await vault.find(noteQuery(input)).catch((e: unknown) => {
      console.error('Obsidian-Notizen nicht lesbar:', e instanceof Error ? e.message : e);
      return [];
    });
  }
  return checkSources(await ai(input, notes, signal), notes);
};
