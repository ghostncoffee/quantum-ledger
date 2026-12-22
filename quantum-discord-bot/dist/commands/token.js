"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const orgClient_1 = require("../lib/orgClient");
const member_1 = require("../lib/member");
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('token')
    .setDescription('Get your own token for Quantum Ledger, which replaces the one you had');
async function execute(interaction) {
    const problem = (0, member_1.memberProblem)(interaction);
    if (problem) {
        await interaction.reply({ content: problem, flags: discord_js_1.MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferReply({ flags: discord_js_1.MessageFlags.Ephemeral }); // only they can see the reply
    const member = await (0, orgClient_1.fetchLinkedMember)(interaction.user.id);
    if (!member) {
        await interaction.editReply(member_1.NOT_LINKED);
        return;
    }
    const { token, replaced } = await (0, orgClient_1.createToken)(member.id);
    await interaction.editReply(`Your personal token:\n\`\`\`${token}\`\`\`\n` +
        'Paste it into **Settings** in Quantum Ledger as the org\'s **Auth token**, and save. ' +
        'Until you do, your app can\'t sync, because nobody can upload under your name without it.' +
        (replaced ? ' Your earlier token has stopped working.' : '') +
        '\n\nDon\'t share it. This message is only shown to you, and `/token` makes a new one if you lose it.');
}
