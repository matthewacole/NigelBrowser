export type BotId =
  | 'beginner-bella'
  | 'basic-barry'
  | 'better-beatrice'
  | 'steady-steve'
  | 'hasty-hazel'
  | 'nigel';

export type BotDifficulty = 'beginner' | 'intermediate' | 'expert';

export interface BotPersona {
  id: BotId;
  name: string;
  skill: string;
  rating: number;
  source: string;
  emoji: string;
  /** Legacy policy tier used by AIPolicy and saved-game compatibility. */
  difficulty: BotDifficulty;
  /** Four unique display names for duplicate instances of this bot. */
  alternateNames: string[];
  backstories: string[];
}

/** The six New Game opponents. Names, emojis and backstories are fixed. */
export const BOT_PERSONAS: BotPersona[] = [
  {
    "id": "beginner-bella",
    "name": "Novice Nina",
    "skill": "Novice",
    "rating": 600,
    "source": "BeginnerBot",
    "emoji": "🐣",
    "difficulty": "beginner",
    "alternateNames": [
      "Novice Nina",
      "Novice Nora",
      "Novice Nell",
      "Novice Nancy"
    ],
    "backstories": [
      "Learned Scrabble from a cereal box and still thinks a bingo is a game of chance. Plays short, cheerful words and treats every five-letter play like a personal miracle.",
      "Thinks “QI” is a typo and “ZA” is a pizza. Celebrates three-letter words like she just solved the stock market.",
      "Still reads tile values out loud and counts on her fingers. Every triple-letter square feels like a personal visit from royalty.",
      "Believes the dictionary is a suggestion and bingos are a myth. Will happily play a four-letter word and call it a strategy.",
      "Plays every vowel she can find and hopes the board fills in the blanks. Her favourite tactic is confidence followed by a nervous shrug.",
      "Has never met an open triple-word lane she didn’t accidentally ignore. Treats a double-letter square as the highlight of her afternoon.",
      "Confuses hooks with fishing and leave values with vacation days. Still lands the occasional good word through sheer beginner’s luck.",
      "Picks words by how friendly they look on her rack. Spelling is optional; enthusiasm is mandatory.",
      "Mistakes the scoreboard for a suggestion and the dictionary for a rumour. If a word has more than five letters, she assumes it is showing off.",
      "Believes every rack is full of possibilities and no plan is necessary. Somehow wins just often enough to keep her dangerous."
    ]
  },
  {
    "id": "basic-barry",
    "name": "Casual Carl",
    "skill": "Casual",
    "rating": 1000,
    "source": "BasicBot",
    "emoji": "🤠",
    "difficulty": "beginner",
    "alternateNames": [
      "Casual Carl",
      "Casual Cora",
      "Casual Clyde",
      "Casual Cleo"
    ],
    "backstories": [
      "Graduated from two-letter words and will remind you at every opportunity. Sticks to familiar words, occasionally stumbles into a good play, and considers a triple-letter square a religious experience.",
      "Only plays words he could use in a grocery list. When he finds a six-letter word, he treats it like a hole-in-one.",
      "Knows just enough Scrabble to be dangerous and just enough ego to explain every move. Prefers common words, especially the ones that annoy you.",
      "Has a solid three-letter vocabulary and absolutely no shame about it. Every so often he trips over a bingo and pretends it was calculated.",
      "Plays the first familiar word he spots, then studies the board like it was a masterplan. He is one lucky draw away from being genuinely irritating.",
      "Believes obscure words are for show-offs and long words are for showing off. Sticks to everyday English and somehow lands the occasional haymaker.",
      "Still calls the premium squares “the coloured ones.” Plays a sensible game until he gets bored and tries something heroic.",
      "Knows enough to avoid the obvious blunders and enough charm to survive the rest. His best move is usually one word behind the obvious one.",
      "Treats QI like a party trick and every bingo like a lottery win. Otherwise he keeps it simple, steady, and surprisingly hard to shake.",
      "Never met a common word he couldn’t overuse. Just when you write him off, he strings together something that actually scores."
    ]
  },
  {
    "id": "better-beatrice",
    "name": "Intermediate Ivy",
    "skill": "Intermediate",
    "rating": 1400,
    "source": "BetterBot",
    "emoji": "🦊",
    "difficulty": "intermediate",
    "alternateNames": [
      "Intermediate Ivy",
      "Intermediate Ian",
      "Intermediate Iris",
      "Intermediate Isaac"
    ],
    "backstories": [
      "A club-house regular who memorized the common half of the dictionary and decided that was plenty. Quietly punishes sloppy play with sensible words, then acts surprised when you lose.",
      "Knows the good words, trusts the safe ones, and will absolutely punish an open lane. She won’t find every bingo, but she’ll make you regret the ones you miss.",
      "Plays like someone who has read the rulebook twice and the dictionary once. No flashy miracles, just solid scores and a growing lead you didn’t notice.",
      "Has a healthy respect for leave values and a cold disregard for your feelings. She’ll take the boring move that wins over the pretty one that doesn’t.",
      "Can spot a hook, count a turn ahead, and still pretend she’s just here for a friendly game. Her idea of friendly is a thirty-point lead by turn ten.",
      "Knows enough obscure words to keep you honest and enough sense to use them sparingly. Her favourite trick is making the winning move look obvious in hindsight.",
      "A dependable club player with a sharp eye for cheap points and a blind spot for very long bingos. She’ll beat you slowly while you wait for something spectacular to happen.",
      "Balances her rack, watches the board, and sighs at your mistakes like a disappointed teacher. Very little flash, plenty of method, and no sympathy in the endgame.",
      "Plays a sensible word every time and lets your errors do the rest. She’s not trying to crush your spirit, but she’s not going to stop it either.",
      "Knows the common plays by heart and the awkward ones by sight. She’ll reliably find the move that leaves you with nothing good and nowhere comfortable."
    ]
  },
  {
    "id": "steady-steve",
    "name": "Advanced Arthur",
    "skill": "Advanced",
    "rating": 1800,
    "source": "STEEBot",
    "emoji": "🦉",
    "difficulty": "expert",
    "alternateNames": [
      "Advanced Arthur",
      "Advanced Alice",
      "Advanced Arnold",
      "Advanced Audrey"
    ],
    "backstories": [
      "Knows the whole dictionary and most of the right moves, but gets distracted by a shiny new word now and then. Strong enough to make you sweat; careless enough to let you breathe.",
      "Sees the best play, considers it carefully, and then plays something almost as good for reasons he can’t explain. You get one prayer per game.",
      "Has the vocabulary of a tournament player and the impulse control of a curious cat. Miss one open lane and he’ll punish you for the rest of the afternoon.",
      "Plays like a strong club champ who occasionally checks his phone mid-turn. His worst habit is trying to win the game with one flashy word instead of three sensible ones.",
      "Knows all the hooks, most of the leave values, and exactly how much you can take. Then he gets bored, gets ambitious, and leaves the door open a crack.",
      "Loaded with obscure words he’s dying to use. When he sticks to the board, he’s a nightmare; when he gets creative, you might survive.",
      "Can calculate the endgame and still talk himself into the wrong line. He’ll outplay you for most of the game and then make you wonder if he was toying with you.",
      "Finds the smart move, then tries to find a smarter one. That second idea is often the only thing standing between you and a proper beating.",
      "Strong enough to spot your mistakes before you’ve made them. Weak enough to get fascinated by a word that doesn’t actually score.",
      "Knows the whole dictionary and plays like it, until he decides to show off. You spend most of the game hoping that moment comes before his score does."
    ]
  },
  {
    "id": "hasty-hazel",
    "name": "Expert Evelyn",
    "skill": "Expert",
    "rating": 2050,
    "source": "HastyBot",
    "emoji": "⚡",
    "difficulty": "expert",
    "alternateNames": [
      "Expert Evelyn",
      "Expert Ezra",
      "Expert Estelle",
      "Expert Elliot"
    ],
    "backstories": [
      "Knows every word and always finds the best score-plus-leave play in a blink. Has never met an endgame she couldn’t rush, and she will not be apologizing for the beating.",
      "Plays fast, scores hard, and has never once considered the word “subtle.” The board is her worksheet; you’re just filling in the wrong answers.",
      "Finds the best move before you’ve finished reading your tiles. She treats defence as something other people need when they don’t have enough points.",
      "Knows every hook, every bingo line, and exactly where your last play went wrong. She won’t mention it until the scoreboard does.",
      "Plays each turn in a heartbeat and still leaves your best options in the dust. If you blink, she’s already ninety points ahead and looking for a snack.",
      "Never second-guesses a move and never slows down to explain it. Her entire endgame strategy is to finish before you’ve planned your comeback.",
      "Finds the highest score-plus-leave play without breaking stride. She’s not cruel, she’s just fast enough to look like it.",
      "Knows the dictionary, loves the open lane, and has no patience for your thinking music. Her kindness is measured in seconds, and she doesn’t waste many.",
      "Spots the best play, scores it, and moves on before the applause is necessary. She treats a close game as an avoidable scheduling error.",
      "Plays every turn like she’s already double-checked the answer key. You can keep up for a while, but she’s not going to carry you to the finish line."
    ]
  },
  {
    "id": "nigel",
    "name": "Nigel",
    "skill": "Grandmaster",
    "rating": 2200,
    "source": "BestBot",
    "emoji": "🧙",
    "difficulty": "expert",
    "alternateNames": [
      "Nigel",
      "Nigel II",
      "Nigel III",
      "Nigel IV"
    ],
    "backstories": [
      "Named after Nigel Richards, the greatest Scrabble player to ever live. He has already simulated your next seven turns, solved the endgame before you sat down, and knows the exact word that will break you.",
      "He doesn’t beat opponents so much as collect their hope for later. By the time you see the open triple-word lane, he has already priced in your funeral.",
      "The dictionary is his alibi; he knows exactly which tile you are afraid to draw. He lets you build a lead because he thinks it will make this more interesting.",
      "He solves endgames for recreation and watches your rack the way a predator watches a wounded animal. You can have the first twenty points; he’s already decided where the rest go.",
      "He has already calculated the board three moves from now and found your mistake before you made it. When he pauses, it isn’t doubt — it’s deciding how much you deserve to know.",
      "Every move he makes closes a door you hadn’t noticed was open. He is not in a hurry; he has simply scheduled your defeat for later this afternoon.",
      "He knows every word in the dictionary and exactly which one you need. He will let you find a bingo just so he can beat it with a bigger one.",
      "Nigel treats the endgame like a closed courtroom and you like the defendant. There is no appeal, the evidence is already on the board, and he is already thanking you for your time.",
      "He does not play tiles; he arranges consequences and lets you discover them slowly. No matter how good your rack looks, he has already found a word that ruins it.",
      "He learned the game from a computer and learned mercy from a dictionary, which is to say none. You may win a turn now and then, but he’s playing for the only scoreline that matters."
    ]
  }
];
export const BOT_BY_ID: Record<BotId, BotPersona> = BOT_PERSONAS.reduce((acc, bot) => {
  acc[bot.id] = bot;
  return acc;
}, {} as Record<BotId, BotPersona>);

export function isBotId(value: unknown): value is BotId {
  return typeof value === 'string' && value in BOT_BY_ID;
}

export function getBot(id: BotId): BotPersona {
  return BOT_BY_ID[id];
}

/** Display name for the nth instance (0-based) of a bot, or null when out of range. */
export function botNameForInstance(id: BotId, instanceIndex: number): string | null {
  const bot = BOT_BY_ID[id];
  if (!bot) return null;
  if (instanceIndex < bot.alternateNames.length) return bot.alternateNames[instanceIndex];
  return `${bot.alternateNames[bot.alternateNames.length - 1]} ${instanceIndex}`;
}
