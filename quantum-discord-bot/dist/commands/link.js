"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const member_1 = require("../lib/member");
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('link')
    .setDescription('Link your Discord account to your name in Quantum Ledger')
    .addStringOption((option) => option.setName('name').setDescription('Your handle, as set in Quantum Ledger').setRequired(true).setMaxLength(64));
async function execute(interaction) {
    const problem = (0, member_1.memberProblem)(interaction);
    if (problem) {
        await interaction.reply({ content: problem, flags: discord_js_1.MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferReply({ flags: discord_js_1.MessageFlags.Ephemeral });
    const { result, username } = await (0, orgClient_1.requestLink)(interaction.user.id, interaction.user.username, interaction.options.getString('name', true).trim());
    const name = `**${(0, discord_js_1.escapeMarkdown)(username)}**`;
    const replies = {
        requested: `An officer now needs to confirm that you're ${name}. After that, \`/token\` and \`/me\` will work.`,
        already_linked: `You're already linked to ${name}.`,
        taken: `${name} is linked to someone else. If that's wrong, ask an officer.`,
        rejected: `${name} was removed from the org. Ask an officer to restore it.`,
    };
    await interaction.editReply(replies[result]);
}
