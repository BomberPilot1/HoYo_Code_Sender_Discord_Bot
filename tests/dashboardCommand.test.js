'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags } = require('discord.js');
const { DashboardCommand } = require('../commands/dashboard');

const translations = {
    'commands.dashboard.title': 'Bot dashboard',
    'commands.dashboard.description': 'Manage your bot settings.',
    'commands.dashboard.webInterface': 'Web interface',
    'commands.dashboard.openDashboard': 'Open dashboard',
    'commands.dashboard.features': 'Features',
    'commands.dashboard.featuresList': 'Configure notifications.',
    'commands.dashboard.requirements': 'Requirements',
    'commands.dashboard.requirementsList': 'Sign in with Discord.',
    'commands.dashboard.footer': 'HoYo Code Sender',
    'commands.dashboard.error': 'The dashboard link could not be loaded.'
};

function fixture(getString = async key => translations[key]) {
    const calls = [];
    const interaction = {
        guildId: 'test-guild',
        client: { user: { displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png' } },
        deferred: false,
        replied: false,
        async deferReply(payload) {
            calls.push({ method: 'deferReply', payload });
            this.deferred = true;
        },
        async reply(payload) {
            calls.push({ method: 'reply', payload });
            this.replied = true;
        },
        async editReply(payload) {
            assert.equal(this.deferred, true, 'An initial response must exist before editing it.');
            calls.push({ method: 'editReply', payload });
        }
    };
    const command = new DashboardCommand();
    command.languageManager = { getString };
    return { command, interaction, calls };
}

test('acknowledges privately before waiting for slow translation lookups', async () => {
    let releaseLookups;
    let enteredLookup;
    const blocked = new Promise(resolve => { releaseLookups = resolve; });
    const entered = new Promise(resolve => { enteredLookup = resolve; });
    const { command, interaction, calls } = fixture(async key => {
        enteredLookup();
        await blocked;
        return translations[key];
    });

    const execution = command.execute(interaction);
    try {
        await entered;
        assert.equal(calls.length, 1, 'Discord must already have an initial response during the lookup.');
        assert.equal(calls[0].method, 'deferReply');
        assert.equal(calls[0].payload.flags, MessageFlags.Ephemeral);
    } finally {
        releaseLookups();
        await execution;
    }
    assert.deepEqual(calls.map(call => call.method), ['deferReply', 'editReply']);
});

test('finishes the deferred response with the configured dashboard link', async t => {
    const previousUrl = process.env.DASHBOARD_URL;
    process.env.DASHBOARD_URL = 'https://dashboard.example.test';
    t.after(() => {
        if (previousUrl === undefined) delete process.env.DASHBOARD_URL;
        else process.env.DASHBOARD_URL = previousUrl;
    });
    const { command, interaction, calls } = fixture();
    await command.execute(interaction);

    assert.deepEqual(calls.map(call => call.method), ['deferReply', 'editReply']);
    const response = calls[1].payload;
    assert.equal(response.embeds.length, 1);
    assert.equal(response.embeds[0].data.title, 'Bot dashboard');
    assert.equal(response.embeds[0].data.fields[0].value,
        '🌐 [Open dashboard](https://dashboard.example.test)');
    assert.equal(response.flags, undefined, 'Privacy was established by the initial response.');
});

test('completes the deferred response with a private error when translations fail', async t => {
    t.mock.method(console, 'error', () => {});
    const { command, interaction, calls } = fixture(async key => {
        if (key === 'commands.dashboard.title') throw new Error('Language database unavailable');
        return translations[key];
    });
    await command.execute(interaction);

    assert.deepEqual(calls.map(call => call.method), ['deferReply', 'editReply']);
    assert.equal(calls[0].payload.flags, MessageFlags.Ephemeral);
    assert.equal(calls[1].payload.content, translations['commands.dashboard.error']);
});
