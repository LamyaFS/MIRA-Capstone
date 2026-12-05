import assert from 'node:assert/strict';
import { test } from 'node:test';

import { COMMAND_PHRASES, exactCommand, matchCommand, phraseScore, similarity, tokens, wordMatch, type VoiceCommandId } from './match.ts';

const PREPARE: VoiceCommandId[] = ['ready', 'back-to-plan', 'skip-exercise', 'play-audio', 'play-video', 'pause-video', 'replay-video'];
const EXECUTE: VoiceCommandId[] = ['done-five', 'add-one', 'remove-one', 'skip-exercise', 'end-session'];
const PLAN: VoiceCommandId[] = ['continue-session', 'end-session'];
const CONFIRM: VoiceCommandId[] = ['yes', 'no'];

test('tokens drop filler words and punctuation', () => {
  assert.deepEqual(tokens('Um, MIRA please — I’m READY!'), ["i'm", 'ready']);
  assert.deepEqual(tokens('...'), []);
});

test('similarity tolerates small recognition errors', () => {
  assert.equal(similarity("i'm", 'im'), 1);
  assert.ok(similarity('session', 'sessions') > 0.8);
  assert.ok(similarity('end', 'and') < 0.75);
  assert.equal(wordMatch('done', "don't"), 0, 'short words must match exactly');
  assert.equal(wordMatch('finish', 'finished'), 0);
  assert.ok(wordMatch('session', 'sessions') > 0.8);
});

test('the button labels themselves are understood', () => {
  assert.equal(matchCommand('I’m Ready — Start Exercise', PREPARE), 'ready');
  assert.equal(matchCommand('Start Session', PLAN), 'continue-session');
  assert.equal(matchCommand('End Session', PLAN), 'end-session');
  assert.equal(matchCommand('Skip Exercise', EXECUTE), 'skip-exercise');
  assert.equal(matchCommand('Play Video', PREPARE), 'play-video');
  assert.equal(matchCommand('Next Exercise', ['next']), 'next');
});

test('loose wording and small mistakes still match', () => {
  assert.equal(matchCommand('okay i am ready now', PREPARE), 'ready');
  assert.equal(matchCommand('im ready', PREPARE), 'ready');
  assert.equal(matchCommand('lets start the exercise', PREPARE), 'ready');
  assert.equal(matchCommand('end sessions', PLAN), 'end-session');
  assert.equal(matchCommand('i finished five', EXECUTE), 'done-five');
  assert.equal(matchCommand("i'm done", EXECUTE), 'done-five');
  assert.equal(matchCommand('read me the instructions', PREPARE), 'play-audio');
  assert.equal(matchCommand('yeah sure', CONFIRM), 'yes');
  assert.equal(matchCommand('no thanks', CONFIRM), 'no');
});

test('only commands on the current screen can match', () => {
  assert.equal(matchCommand('end the session', PREPARE), null);
  assert.equal(matchCommand('yes', EXECUTE), null);
  assert.equal(matchCommand('done', ['complete-exercise', 'end-session']), 'complete-exercise');
});

test('what the Jetson microphone really produced does not trigger the wrong thing', () => {
  const COUNTDOWN: VoiceCommandId[] = ['cancel-countdown'];
  assert.equal(matchCommand("i'm ready", COUNTDOWN), null, '"ready" never cancels the countdown');
  assert.equal(matchCommand('done', CONFIRM), null, "done is not don't");
  assert.equal(matchCommand('show finish', EXECUTE), null);
  assert.equal(matchCommand('add a the', EXECUTE), null);
  assert.equal(matchCommand('i go', PREPARE), null);
  assert.equal(matchCommand('cancel start the session please', PLAN), 'continue-session', '"can you" heard as "cancel"');
  assert.equal(matchCommand('cancel start the session please', EXECUTE), null, 'never ends the session');
  assert.equal(matchCommand('can you start the session please', PLAN), 'continue-session');
  for (const text of ['how', 'this is', 'the', 'no listen']) {
    assert.equal(matchCommand(text, [...PREPARE, ...EXECUTE, ...PLAN]), null, text);
  }
});

test('unrelated speech does not trigger anything', () => {
  for (const text of ['what time is it', 'my shoulder hurts a bit', 'hello there', '', 'the']) {
    assert.equal(matchCommand(text, [...PREPARE, ...EXECUTE]), null, text);
  }
});

test('equal matches go to the first registered command', () => {
  assert.equal(matchCommand('skip', ['skip-rest', 'skip-exercise']), 'skip-rest');
});

test('phrase scores stay within 0-1 and exact phrases score 1', () => {
  assert.equal(phraseScore(['next'], ['next']), 1);
  assert.ok(phraseScore(['next', 'one'], ['next']) < 1);
  assert.equal(phraseScore([], ['next']), 0);
});

test('every command has phrases', () => {
  for (const [id, list] of Object.entries(COMMAND_PHRASES)) assert.ok(list.length > 0, id);
});

test('an exact phrase picks its command at once, anything else is left to MIRA', () => {
  assert.equal(exactCommand('Start.', ['start', 'skip-exercise']), 'start');
  assert.equal(exactCommand('Cancel!', ['cancel-countdown']), 'cancel-countdown');
  assert.equal(exactCommand('cancel', CONFIRM), 'no');
  assert.equal(exactCommand('could you start please', ['start']), null);
  assert.equal(exactCommand('stat', ['start']), null);
  assert.equal(exactCommand('', ['start']), null);
});
