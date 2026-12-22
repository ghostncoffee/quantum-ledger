"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.data = void 0;
exports.autocomplete = autocomplete;
exports.execute = execute;
const discord_js_1 = require("discord.js");
const config_1 = require("../config");
const orgClient_1 = require("../lib/orgClient");
const officer_1 = require("../lib/officer");
const requests_1 = require("../requests");
exports.data = new discord_js_1.SlashCommandBuilder()
    .setName('members')
    .setDescription('Officers: approve, remove or restore members')
    .addSubcommand((sub) => sub.setName('pending').setDescription('Show who is waiting for approval'))
    .addSubcommand((sub) => sub
    .setName('remove')
    .setDescription('Hide a member and stop their personal token')
    .addStringOption((o) => o.setName('name').setDescription('Member name').setRequired(true).setAutocomplete(true)))
    .addSubcommand((sub) => sub
    .setName('restore')
    .setDescription('Bring back a removed member')
    .addStringOption((o) => o.setName('name').setDescription('Member name').setRequired(true).setAutocomplete(true)));
// Discord hides the command from everyone else, unless officers are recognised by a role it can't check.
if (!config_1.config.officerRoleId)
    exports.data.setDefaultMemberPermissions(discord_js_1.PermissionFlagsBits.ManageGuild);
const matching = async (subcommand) => {
    const status = subcommand === 'restore' ? 'rejected' : 'approved';
    return (await (0, orgClient_1.fetchMembers)()).filter((m) => m.status === status);
};
async function autocomplete(interaction) {
    if ((0, officer_1.officerProblem)(interaction)) {
        await interaction.respond([]);
        return;
    }
    const typed = interaction.options.getFocused().toLowerCase();
    const members = await matching(interaction.options.getSubcommand());
    await interaction.respond(members.filter((m) => m.username.toLowerCase().includes(typed)).slice(0, 25).map((m) => ({ name: m.username, value: m.username })));
}
async function execute(interaction) {
    const problem = (0, officer_1.officerProblem)(interaction);
    if (problem) {
        await interaction.reply({ content: problem, flags: discord_js_1.MessageFlags.Ephemeral });
        return;
    }
    await interaction.deferReply({ flags: discord_js_1.MessageFlags.Ephemeral });
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'pending') {
        const requests = await (0, orgClient_1.fetchRequests)();
        await interaction.editReply(requests.length ? (0, requests_1.buildRequests)(requests) : 'Nobody is waiting for approval.');
        return;
    }
    // An exact name only: a closest match could remove the wrong person.
    const name = interaction.options.getString('name', true);
    const member = (await matching(subcommand)).find((m) => m.username.toLowerCase() === name.trim().toLowerCase());
    if (!member) {
        await interaction.editReply(`There's no ${subcommand === 'restore' ? 'removed' : 'approved'} member called "${(0, discord_js_1.escapeMarkdown)(name)}".`);
        return;
    }
    await (0, orgClient_1.setMemberStatus)(member.id, subcommand === 'restore' ? 'approved' : 'rejected');
    await interaction.editReply(subcommand === 'restore'
        ? `**${(0, discord_js_1.escapeMarkdown)(member.username)}** is a member again. If they had a personal token, they need a new one from \`/token\`.`
        : `**${(0, discord_js_1.escapeMarkdown)(member.username)}** was removed. Their data is hidden but kept, so \`/members restore\` brings it back.`);
}
