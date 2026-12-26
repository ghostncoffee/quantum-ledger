import {
  AutocompleteInteraction, ChatInputCommandInteraction, SlashCommandBuilder, SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import * as stats from './stats';
import * as leaderboard from './leaderboard';
import * as fleet from './fleet';
import * as ship from './ship';
import * as blueprint from './blueprint';
import * as op from './op';
import * as goal from './goal';
import * as me from './me';
import * as link from './link';
import * as token from './token';
import * as servername from './servername';
import * as members from './members';
import * as wipe from './wipe';
import * as settings from './settings';
import * as panel from './panel';
import * as help from './help';

export interface Command {
  data: SlashCommandBuilder | SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder;
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

export const commands: Command[] = [stats, leaderboard, fleet, ship, blueprint, op, goal, me, servername, link, token, members, wipe, settings, panel, help];
