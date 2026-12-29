import type { Tile } from './Tile';
import type { BotId } from './bots';
import { BOT_BY_ID, botNameForInstance } from './bots';

export type { BotId, BotPersona, BotDifficulty } from './bots';
export { BOT_PERSONAS, BOT_BY_ID, getBot, botNameForInstance, isBotId } from './bots';

export type PlayerType = 'human' | 'computer';
export type Difficulty = 'beginner' | 'intermediate' | 'expert';

export interface Player {
  id: string;
  name: string;
  type: PlayerType;
  difficulty: Difficulty | null;
  /** Set when this computer player is one of the six New Game bot personas. */
  botId?: BotId | null;
  score: number;
  rack: Tile[];
  consecutivePasses: number;
}

export function createPlayer(
  name: string,
  type: PlayerType,
  difficulty?: Difficulty,
  botId?: BotId | null
): Player {
  return {
    id: crypto.randomUUID(),
    name,
    type,
    difficulty: difficulty ?? null,
    botId: type === 'computer' ? (botId ?? null) : null,
    score: 0,
    rack: [],
    consecutivePasses: 0,
  };
}

export function createBotPlayer(botId: BotId, name?: string, instanceIndex = 0): Player {
  const bot = BOT_BY_ID[botId];
  const displayName = name ?? botNameForInstance(botId, instanceIndex) ?? bot.name;
  return createPlayer(displayName, 'computer', bot.difficulty, botId);
}

/** Unique display names for every bot instance in a table. */
export function assignBotDisplayNames(botIds: (BotId | null | undefined)[]): (string | undefined)[] {
  const counts: Partial<Record<BotId, number>> = {};
  return botIds.map(botId => {
    if (!botId) return undefined;
    const index = counts[botId] ?? 0;
    counts[botId] = index + 1;
    return botNameForInstance(botId, index) ?? BOT_BY_ID[botId]?.name;
  });
}

export function difficultyDisplayName(d: Difficulty): string {
  switch (d) {
    case 'beginner': return 'Beginner';
    case 'intermediate': return 'Intermediate';
    case 'expert': return 'Expert';
  }
}

export function difficultyAiName(d: Difficulty): string {
  switch (d) {
    case 'beginner': return 'Beginner Bob';
    case 'intermediate': return 'Intermediate Ivy';
    case 'expert': return 'Expert Nigel';
  }
}

/** Minimal player shape needed to render a character placeholder. */
export type PlayerCharacter = Pick<Player, 'type' | 'name' | 'botId'> & {
  difficulty?: Difficulty | null;
};

/** Human-facing skill label: bot skill (e.g. "Novice") or legacy difficulty tier. */
export function playerSkillLabel(player: PlayerCharacter): string {
  if (player.type !== 'computer') return 'Human';
  if (player.botId && BOT_BY_ID[player.botId]) return BOT_BY_ID[player.botId].skill;
  return player.difficulty ? difficultyDisplayName(player.difficulty) : 'AI';
}

/** Emoji shown on the character's tile placeholder. */
export function playerEmoji(player: PlayerCharacter): string {
  if (player.type === 'computer' && player.botId && BOT_BY_ID[player.botId]) {
    return BOT_BY_ID[player.botId].emoji;
  }
  return player.type === 'computer' ? '🤖' : '🧑';
}

/** Corner letter on the character's tile placeholder. */
export function playerTileLetter(player: PlayerCharacter): string {
  if (player.type === 'computer' && player.botId && BOT_BY_ID[player.botId]) {
    return BOT_BY_ID[player.botId].name[0]?.toUpperCase() ?? 'A';
  }
  if (player.type === 'computer') return 'A';
  const first = player.name.trim()[0];
  return first ? first.toUpperCase() : 'Y';
}

export function playerRating(player: PlayerCharacter): number | null {
  if (player.type === 'computer' && player.botId && BOT_BY_ID[player.botId]) {
    return BOT_BY_ID[player.botId].rating;
  }
  return null;
}
