// Grader entry point (`node main.ts`): strategy.ts holds the bot,
// vendor/makefun-bot.ts is the kit SDK copied byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
