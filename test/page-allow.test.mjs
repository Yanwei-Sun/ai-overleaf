// The program is on this computer: Chrome asks once whether Overleaf may reach it, and the box says what to do.
import test from 'node:test'
import assert from 'node:assert/strict'
import { desk, until } from './lib/overleaf-desk.mjs'

const NEAR = { near: true, listen: false, width: 1000, height: 620 }
/** What Chrome has been told: 'granted' or 'denied'. It counts as long as the session with Chrome is there. */
const answer = async (p, setting) => (await p.createCDPSession()).send('Browser.setPermission', { origin: 'https://www.overleaf.com', permission: { name: 'loopback-network' }, setting })
const note = h => h.p.evaluate(() => { const x = document.querySelector('#ask-claude').shadowRoot.querySelector('.note'); return x.hidden ? null : x.textContent })
/** All of it is in the window. */
const whole = h => h.p.evaluate(() => { const x = document.querySelector('#ask-claude').shadowRoot.querySelector('.note'); const r = x.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && x.scrollHeight <= x.clientHeight })
const press = async h => { const r = await until(() => h.button('corner'), 'the button'); await h.p.mouse.click(r.x + r.w / 2, r.y + r.h / 2) }
const quiet = h => { h.problems.splice(0, 100, ...h.problems.filter(x => !/ERR_|Failed to load/.test(x))) }

test('he has pressed "Block": the box says how to change it, and then it comes by itself', async () => {
  await desk('blocked', async h => {
    await press(h)
    await until(async () => await note(h) === 'Chrome does not let Overleaf reach your AI. Click the sign left of the address and switch on "Apps on device".', 'what to do')
    assert.ok(await whole(h))
    await h.shot('30-blocked')
    await answer(h.p, 'granted')
    await until(h.shown, 'the box')
    assert.equal(await note(h), null)
    quiet(h)
  }, { ...NEAR, first: p => answer(p, 'denied') })
})

// Without a screen Chrome does not ask, it refuses.
test('Chrome asks: the box says so, the question stays, and after "Allow" the box is there', { skip: !process.env.GITHUB_ACTIONS && 'it needs a screen of its own' }, async () => {
  await desk('asks', async h => {
    let tries = 0
    h.p.on('request', r => { if (r.url().endsWith('/ask')) tries++ })
    await press(h)
    await until(async () => await note(h) === 'Please click "Allow" at the top left.', 'what to do')
    assert.ok(await whole(h))
    await h.shot('31-asks')
    tries = 0
    await h.p.evaluate(() => new Promise(resolve => setTimeout(resolve, 13000)))
    assert.equal(await note(h), 'Please click "Allow" at the top left.')
    assert.equal(tries, 0, 'the page waits for the answer')
    await answer(h.p, 'granted')
    await until(h.shown, 'the box')
    assert.equal(await note(h), null)
    quiet(h)
  }, { ...NEAR, screen: true })
})
