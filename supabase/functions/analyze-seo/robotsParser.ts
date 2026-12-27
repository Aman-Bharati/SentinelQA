// Pure TypeScript robots.txt parser and URL matcher for CrawlOrchestrator.

export interface RobotsRule {
  type: "allow" | "disallow";
  pattern: string;
}

export interface RobotsRules {
  rules: RobotsRule[];
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesPattern(pathWithQuery: string, pattern: string): boolean {
  if (!pattern) return false;
  let regexStr = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      regexStr += ".*";
    } else if (ch === "$" && i === pattern.length - 1) {
      regexStr += "$";
    } else {
      regexStr += escapeRegexChar(ch);
    }
  }
  try {
    return new RegExp(regexStr).test(pathWithQuery);
  } catch {
    return pathWithQuery.startsWith(pattern);
  }
}

export function parseRobotsTxt(
  content: string | null | undefined,
  botNames: string[] = ["sentinelqabot", "*"],
): RobotsRules {
  if (!content || !content.trim()) {
    return { rules: [] };
  }

  const normalizedBots = botNames.map((b) => b.toLowerCase());
  const groups: { agents: string[]; rules: RobotsRule[] }[] = [];
  let currentGroup: { agents: string[]; rules: RobotsRule[] } | null = null;
  let seenRuleInGroup = false;

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const noComment = rawLine.split("#")[0].trim();
    if (!noComment) {
      if (currentGroup && seenRuleInGroup) {
        groups.push(currentGroup);
        currentGroup = null;
        seenRuleInGroup = false;
      }
      continue;
    }

    const colonIdx = noComment.indexOf(":");
    if (colonIdx === -1) continue;

    const field = noComment.slice(0, colonIdx).trim().toLowerCase();
    const value = noComment.slice(colonIdx + 1).trim();

    if (field === "user-agent") {
      if (!currentGroup || seenRuleInGroup) {
        if (currentGroup) groups.push(currentGroup);
        currentGroup = { agents: [], rules: [] };
        seenRuleInGroup = false;
      }
      if (value) {
        currentGroup.agents.push(value.toLowerCase());
      }
    } else if ((field === "disallow" || field === "allow") && currentGroup) {
      seenRuleInGroup = true;
      if (value) {
        currentGroup.rules.push({ type: field, pattern: value });
      }
    }
  }

  if (currentGroup) {
    groups.push(currentGroup);
  }

  // Prefer specific bot match over wildcard '*'
  for (const bot of normalizedBots) {
    const matching = groups.filter((g) => g.agents.includes(bot));
    if (matching.length > 0) {
      return {
        rules: matching.flatMap((g) => g.rules),
      };
    }
  }

  return { rules: [] };
}

export function isUrlAllowedByRobots(urlString: string, parsedRules: RobotsRules): boolean {
  if (!parsedRules.rules || parsedRules.rules.length === 0) {
    return true;
  }

  let pathWithQuery = "/";
  try {
    const u = new URL(urlString);
    pathWithQuery = `${u.pathname || "/"}${u.search || ""}`;
  } catch {
    return true;
  }

  // Standard longest-match wins; on tie, Allow beats Disallow
  let bestMatch: RobotsRule | null = null;
  for (const rule of parsedRules.rules) {
    if (!matchesPattern(pathWithQuery, rule.pattern)) continue;
    if (!bestMatch) {
      bestMatch = rule;
      continue;
    }
    if (rule.pattern.length > bestMatch.pattern.length) {
      bestMatch = rule;
    } else if (rule.pattern.length === bestMatch.pattern.length && rule.type === "allow") {
      bestMatch = rule;
    }
  }

  if (!bestMatch) return true;
  return bestMatch.type === "allow";
}
