#!/usr/bin/env node
// Attribution check: a PR must not credit the work to an AI assistant.
// CI usage:  PR_TITLE=… PR_BODY=… node scripts/attribution.js BASE HEAD
// Checks (case-insensitively) message, author and committer of every commit
// in BASE..HEAD, plus the PR title and body. Exits 1 if it finds something.
// Names are assembled from pieces because this file must not contain them whole.
'use strict';
const { execFileSync } = require('node:child_process');

const j = (...p) => p.join('');
// AI assistants and their makers.
const NAMES = [
	j('cla', 'ude'),
	j('anthro', 'pic'),
	j('chat', 'gpt'),
	j('open', 'ai'),
	j('co', 'pilot'),
	j('gem', 'ini'),
	j('co', 'dex'),
	j('ai', 'der'),
];
const NAMES_RE = NAMES.join('|');

const RULES = [
	{
		description: 'co-author trailer naming an AI assistant or its maker',
		re: new RegExp(
			`^[ \\t]*co-authored-by:.*(?:${NAMES_RE}|noreply@${j('anthro', 'pic')}\\.com)`,
			'im',
		),
	},
	{
		description: 'session trailer or link of an AI coding tool',
		re: new RegExp(
			`^[ \\t]*[a-z-]*session[a-z-]*:[ \\t]*\\S*(?:${NAMES_RE}|cursor)|(?:${j('cla', 'ude')}\\.ai|cursor\\.com|${j('chat', 'gpt')}\\.com)/\\S*(?:code|session|agents?|tasks?)/?\\S*`,
			'im',
		),
	},
	{
		description: '«generated/written/created/assisted by/with» phrase followed by an AI assistant',
		re: new RegExp(
			`\\b(?:generated|written|created|assisted|authored|made|built|co-authored)\\s+(?:with|by)\\s+[\\[*_\`(]{0,3}\\s*(?:${NAMES_RE})`,
			'i',
		),
	},
	{
		description: 'robot emoji',
		re: /\u{1F916}/u,
	},
];

const IDENTITY_RE = new RegExp(NAMES_RE, 'i');

// Returns the list of problems ("where: rule") of a PR.
// pr = { title, body, commits: [{ sha, message, authorName, authorEmail, committerName, committerEmail }] }
function check(pr) {
	const problems = [];
	const text = (where, s) => {
		for (const r of RULES) if (r.re.test(s || '')) problems.push(`${where}: ${r.description}`);
	};
	text('PR title', pr.title);
	text('PR body', pr.body);
	for (const c of pr.commits || []) {
		const id = `commit ${String(c.sha || '?').slice(0, 10)}`;
		text(`${id} (message)`, c.message);
		for (const [role, name, email] of [
			['author', c.authorName, c.authorEmail],
			['committer', c.committerName, c.committerEmail],
		]) {
			if (IDENTITY_RE.test(name || '') || IDENTITY_RE.test(email || '')) {
				problems.push(`${id}: ${role} whose name or email contains the name of an AI assistant or its maker`);
			}
		}
	}
	return problems;
}

function commitsFrom(base, head) {
	const out = execFileSync(
		'git',
		['log', '--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B%x1e', `${base}..${head}`],
		{ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
	);
	return out
		.split('\x1e')
		.map((s) => s.replace(/^\n/, ''))
		.filter((s) => s.trim())
		.map((s) => {
			const [sha, authorName, authorEmail, committerName, committerEmail, message] = s.split('\x1f');
			return { sha, authorName, authorEmail, committerName, committerEmail, message };
		});
}

function main(argv, env) {
	const [base, head] = argv;
	if (!base || !head) {
		console.error("usage: node scripts/attribution.js BASE HEAD (PR_TITLE and PR_BODY in the environment)");
		return 2;
	}
	const problems = check({ title: env.PR_TITLE, body: env.PR_BODY, commits: commitsFrom(base, head) });
	if (problems.length === 0) {
		console.log('attribution: no attribution found');
		return 0;
	}
	for (const p of problems) console.error(`attribution: ${p}`);
	return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2), process.env));

module.exports = { check };
