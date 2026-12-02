import type { ClaimItem } from './types';

type AuditHypothesis = {
  rank: number;
  text: string;
  claims: ClaimItem[];
};

type AskAudit =
  | { kind: 'gemini'; provider: 'Gemini'; topic: string; hypotheses: AuditHypothesis[] }
  | { kind: 'bedrock'; provider: string; modelId: string; question: string }
  | { kind: 'none'; provider: null };

export function formatBedrockProvider(modelId: string): string {
  const lower = modelId.toLowerCase();
  const family = lower.includes('opus')
    ? 'Opus'
    : lower.includes('sonnet')
      ? 'Sonnet'
      : lower.includes('haiku')
        ? 'Haiku'
        : '';
  const versionMatch = lower.match(/(?:opus|sonnet|haiku)-(\d+)(?:[-.](\d+))?/);
  const version = versionMatch
    ? versionMatch[2]
      ? `${versionMatch[1]}.${versionMatch[2]}`
      : versionMatch[1]
    : '';
  if (family && version) return `Claude ${family} ${version} on Bedrock`;
  if (family) return `Claude ${family} on Bedrock`;
  return 'Claude on Bedrock';
}

export function readAskAudit(raw: string): AskAudit {
  if (!raw) return { kind: 'none', provider: null };

  try {
    // Bedrock records one request per line. Gemini sends a single request.
    const firstRequest = JSON.parse(raw.split('\n', 1)[0]);
    if (typeof firstRequest?.modelId === 'string') {
      const question = firstRequest.messages?.[0]?.content?.[0]?.text;
      return {
        kind: 'bedrock',
        provider: formatBedrockProvider(firstRequest.modelId),
        modelId: firstRequest.modelId,
        question: typeof question === 'string' ? question : '',
      };
    }

    const input = firstRequest?.contents?.[0]?.parts?.[0]?.text;
    if (typeof input === 'string' && firstRequest.systemInstruction) {
      const evidence = JSON.parse(input);
      if (typeof evidence?.topic === 'string' && Array.isArray(evidence.hypotheses)) {
        const hypotheses: AuditHypothesis[] = [];
        for (const item of evidence.hypotheses) {
          if (
            !Number.isInteger(item?.rank) || typeof item?.text !== 'string'
            || !Array.isArray(item?.claims)
          ) continue;
          const claims = item.claims.filter((claim: ClaimItem) =>
            typeof claim?.text === 'string'
            && Array.isArray(claim?.record_ids)
            && claim.record_ids.every((id) => typeof id === 'string')
          );
          hypotheses.push({ rank: item.rank, text: item.text, claims });
        }
        return { kind: 'gemini', provider: 'Gemini', topic: evidence.topic, hypotheses };
      }
    }
  } catch {
    // Older responses may contain plain text. The exact request stays available.
  }
  return { kind: 'none', provider: null };
}
