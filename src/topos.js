/**
 * Contextual, sheaf-inspired matching utilities.
 *
 * The user's own map remains the source of truth. These functions do not
 * create or edit map edges. They operate on user-approved feature summaries.
 * This is an operational compatibility model, not a proof of a Grothendieck
 * topos or a complete sheaf implementation.
 */

export const CONTEXT_WEIGHTS = Object.freeze({
  motifs: 0.30,
  feelings: 0.18,
  places: 0.18,
  figures: 0.16,
  narrativeRoles: 0.18
});

const MIN_SHARED_CONTEXTS = 2;
const DEFAULT_THRESHOLD = 0.58;

function values(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) return value.split(",");
  return [];
}

function norm(value) {
  return String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase();
}

function featureSet(dream, key) {
  const aliases = {
    motifs: ["motifs"],
    feelings: ["feelings", "feeling"],
    places: ["places", "place"],
    figures: ["figures"],
    narrativeRoles: ["narrativeRoles", "narrativeRole"]
  };
  const raw = (aliases[key] ?? [key]).flatMap(name =>
    values(dream?.[name] ?? dream?.features?.[name])
  );
  return new Set(raw.map(norm).filter(Boolean));
}

function jaccard(left, right) {
  if (!left.size || !right.size) return null;
  let intersection = 0;
  for (const item of left) if (right.has(item)) intersection++;
  return intersection / (left.size + right.size - intersection);
}

function contextEvidence(a, b) {
  const evidence = [];
  let supportedWeight = 0;
  let weightedScore = 0;

  for (const [context, weight] of Object.entries(CONTEXT_WEIGHTS)) {
    const left = featureSet(a, context);
    const right = featureSet(b, context);
    const score = jaccard(left, right);
    if (score === null) continue;

    supportedWeight += weight;
    weightedScore += weight * score;
    const shared = [...left].filter(item => right.has(item));
    evidence.push({ context, score, shared, weight });
  }

  return { evidence, supportedWeight, weightedScore };
}

/**
 * Similarity of two dreams within their shared interpretive contexts.
 * Empty contexts are unknown and excluded; they are never treated as a mismatch.
 */
export function compareDreams(a, b, { threshold = DEFAULT_THRESHOLD } = {}) {
  const totalWeight = Object.values(CONTEXT_WEIGHTS).reduce((sum, weight) => sum + weight, 0);
  const { evidence, supportedWeight, weightedScore } = contextEvidence(a, b);

  if (!supportedWeight) {
    return { score: 0, coverage: 0, coherent: false, eligible: false, evidence: [] };
  }

  const localSimilarity = weightedScore / supportedWeight;
  const coverage = supportedWeight / totalWeight;
  const sharedCount = evidence.filter(item => item.shared.length > 0).length;

  // Coverage discounts pairs supported by only a small slice of the shared context.
  const score = localSimilarity * Math.sqrt(coverage);
  const coherent = sharedCount >= MIN_SHARED_CONTEXTS;
  const eligible = coherent && score >= threshold;

  return {
    score: round(score),
    localSimilarity: round(localSimilarity),
    coverage: round(coverage),
    coherent,
    eligible,
    evidence
  };
}

/**
 * Symmetric best-match score between two users.
 * Only dreams explicitly marked shareForMatching participate. Raw narratives and
 * recordings are not needed: callers should provide feature-only dream objects.
 */
export function compareUsers(userA, userB, { threshold = DEFAULT_THRESHOLD } = {}) {
  const dreamsA = (userA?.dreams ?? []).filter(dream => dream.shareForMatching === true);
  const dreamsB = (userB?.dreams ?? []).filter(dream => dream.shareForMatching === true);

  if (!dreamsA.length || !dreamsB.length) {
    return { score: 0, eligible: false, evidence: [], reason: "No mutually opted-in dream features." };
  }

  const matrix = dreamsA.map(a => dreamsB.map(b => ({ a, b, ...compareDreams(a, b) })));
  const bestA = matrix.map(row => row.reduce((best, item) => item.score > best.score ? item : best, row[0]));
  const bestB = dreamsB.map((_, j) => matrix.reduce((best, row) => row[j].score > best.score ? row[j] : best, matrix[0][j]));

  const directionalA = mean(bestA.map(item => item.score));
  const directionalB = mean(bestB.map(item => item.score));
  const score = round((directionalA + directionalB) / 2);
  const supportingPairs = new Map();
  for (const item of [...bestA, ...bestB]) {
    if (item.coherent) supportingPairs.set(item.a.id + "::" + item.b.id, item);
  }
  const evidence = [...supportingPairs.values()];
  const eligible = score >= threshold && evidence.length > 0;

  return {
    score,
    eligible,
    evidence: evidence.map(item => ({
      dreamA: item.a.id,
      dreamB: item.b.id,
      score: item.score,
      contexts: item.evidence
    }))
  };}

/**
 * Conservative complete-link clustering: groups merge only when every
 * cross-pair passes the threshold. This limits "A resembles B, B resembles C,
 * therefore A resembles C" chain effects. Users may belong to multiple
 * context-specific clusters in a later version.
 */
export function clusterUsers(users, { threshold = DEFAULT_THRESHOLD } = {}) {
  const active = users.filter(user => user.dreams?.some(dream => dream.shareForMatching === true));
  const pairs = new Map();
  const key = (a, b) => [a, b].sort().join("::");

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      pairs.set(key(active[i].id, active[j].id), compareUsers(active[i], active[j], { threshold }));
    }
  }

  const score = (a, b) => pairs.get(key(a, b))?.score ?? 0;
  let clusters = active.map(user => [user]);

  while (true) {
    let best = null;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const crossScores = clusters[i].flatMap(a => clusters[j].map(b => score(a.id, b.id)));
        if (!crossScores.length || crossScores.some(value => value < threshold)) continue;
        const mergeScore = Math.min(...crossScores);
        if (!best || mergeScore > best.score) best = { i, j, score: mergeScore };
      }
    }
    if (!best) break;
    const merged = [...clusters[best.i], ...clusters[best.j]];
    clusters = clusters.filter((_, index) => index !== best.i && index !== best.j);
    clusters.push(merged);
  }

  return clusters
    .filter(cluster => cluster.length > 1)
    .map(cluster => ({
      members: cluster.map(user => user.id),
      cohesion: round(Math.min(...cluster.flatMap((a, index) =>
        cluster.slice(index + 1).map(b => score(a.id, b.id))
      )))
    }));
}

function mean(list) {
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0;
}
function round(value) { return Math.round(value * 1000) / 1000; }
