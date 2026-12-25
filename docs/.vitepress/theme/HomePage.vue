<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { copy } from './home-copy'
import icon from './assets/icon.png'
import badge from './assets/app-store.svg'
import filmEn from './assets/film-en.mp4'
import filmZh from './assets/film-zh.mp4'
import poster from './assets/film.webp'
import BrokenLine from './BrokenLine.vue'
import run from './assets/run.mp4'
import runStill from './assets/phone-run.webp'
import settings from './assets/phone-settings.webp'
import agent from './assets/phone-agent.webp'
import servers from './assets/phone-servers.webp'
import gallery from './assets/pad-gallery.webp'

const props = defineProps<{ lang: 'en' | 'zh' }>()
const t = computed(() => copy[props.lang])
const film = props.lang === 'zh' ? filmZh : filmEn
const store = 'https://apps.apple.com/us/app/comfy-portal/id6741044736'

const playing = ref(false)
const player = ref<HTMLVideoElement>()
async function play() {
  playing.value = true
  await nextTick()
  player.value?.focus()
  player.value?.play().catch(() => {})
}

/** The run plays while it is on screen, and not at all for people who asked for less motion. */
const clip = ref<HTMLVideoElement>()
let watcher: IntersectionObserver | undefined
onMounted(() => {
  if (location.hash === '#film') document.getElementById('film')?.scrollIntoView()
  const video = clip.value
  if (!video || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  watcher = new IntersectionObserver(
    ([entry]) => (entry.isIntersecting ? video.play().catch(() => {}) : video.pause()),
    { threshold: 0.35 }
  )
  watcher.observe(video)
})
onBeforeUnmount(() => watcher?.disconnect())
</script>

<template>
  <main class="home" :lang="lang">
    <header class="hero">
      <h1><BrokenLine :text="t.title" /></h1>
      <p class="lead">{{ t.lead }}</p>
      <div class="actions">
        <a :href="store" class="badge"><img :src="badge" :alt="t.appStore" width="150" height="50" /></a>
        <a :href="withBase(t.guide)" class="more">{{ t.setUp }}</a>
      </div>
      <p class="need">{{ t.need }}</p>
    </header>

    <div id="film" class="film">
      <video v-if="playing" ref="player" :src="film" :poster="poster" controls playsinline preload="none" />
      <button v-else type="button" @click="play">
        <img :src="poster" alt="" width="1800" height="1013" />
        <span class="play">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7Z" /></svg>
          {{ t.watch }}
        </span>
      </button>
    </div>

    <section class="split">
      <div class="words">
        <h2><BrokenLine :text="t.page.title" /></h2>
        <p>{{ t.page.text }}</p>
        <p>{{ t.page.more }}</p>
      </div>
      <div class="stage"><div class="phone"><img :src="settings" :alt="t.page.alt" width="720" height="1564" loading="lazy" /></div></div>
    </section>

    <section class="split flip">
      <div class="words">
        <h2><BrokenLine :text="t.shape.title" /></h2>
        <p>{{ t.shape.text }}</p>
        <p>{{ t.shape.more }}</p>
      </div>
      <div class="stage">
        <svg class="arcs" viewBox="0 0 600 600" aria-hidden="true">
          <circle v-for="r in [150, 195, 240, 285]" :key="r" cx="300" cy="300" :r="r" pathLength="360" />
          <circle class="live" cx="300" cy="300" r="240" pathLength="360" />
        </svg>
        <div class="phone"><video ref="clip" :src="run" :poster="runStill" :aria-label="t.shape.alt" muted loop playsinline preload="metadata" width="640" height="1392" /></div>
      </div>
    </section>

    <section class="wide">
      <div class="words">
        <h2><BrokenLine :text="t.gallery.title" /></h2>
        <p>{{ t.gallery.text }}</p>
      </div>
      <div class="pad"><img :src="gallery" :alt="t.gallery.alt" width="1800" height="1350" loading="lazy" /></div>
    </section>

    <section class="split">
      <div class="words">
        <h2><BrokenLine :text="t.agent.title" /></h2>
        <p>{{ t.agent.text }}</p>
        <p>{{ t.agent.more }}</p>
      </div>
      <div class="stage"><div class="phone"><img :src="agent" :alt="t.agent.alt" width="720" height="1564" loading="lazy" /></div></div>
    </section>

    <section class="split flip connect">
      <div class="words">
        <h2><BrokenLine :text="t.connect.title" /></h2>
        <ol>
          <li v-for="step in t.connect.steps" :key="step.name">
            <h3>{{ step.name }}</h3>
            <p>{{ step.text }}</p>
            <code v-if="step.code">{{ step.code }}</code>
          </li>
        </ol>
        <p class="links">
          <a v-for="link in t.connect.links" :key="link.href" :href="link.href.startsWith('/') ? withBase(link.href) : link.href">{{ link.name }}</a>
        </p>
      </div>
      <div class="stage low"><div class="phone"><img :src="servers" :alt="t.connect.alt" width="720" height="1564" loading="lazy" /></div></div>
    </section>

    <section class="versions">
      <h2><BrokenLine :text="t.versions.title" /></h2>
      <dl>
        <div v-for="v in t.versions.rows" :key="v.device">
          <dt>{{ v.device }}</dt>
          <dd><b>{{ v.version }}</b><span>{{ v.text }}</span><a :href="v.href">{{ v.link }}</a></dd>
        </div>
      </dl>
    </section>

    <section class="end">
      <img :src="icon" alt="" width="88" height="88" loading="lazy" />
      <h2><BrokenLine :text="t.end.title" /></h2>
      <a :href="store" class="badge"><img :src="badge" :alt="t.appStore" width="150" height="50" loading="lazy" /></a>
      <p>{{ t.end.text }}</p>
      <p class="links"><a :href="withBase(t.faq.href)">{{ t.faq.name }}</a><a href="https://github.com/ShunL12324/comfy-portal/issues">{{ t.end.issues }}</a><a href="mailto:liushun0574@gmail.com">liushun0574@gmail.com</a></p>
    </section>
  </main>
</template>

<style scoped>
.home { max-width: 1168px; margin: 0 auto; padding: 0 24px 96px; color: var(--vp-c-text-1); }
h1, h2 { font-weight: 600; letter-spacing: -0.03em; line-height: 1.06; text-wrap: balance; }
h1 { font-size: clamp(44px, 7.4vw, 92px); }
h2 { font-size: clamp(32px, 4.2vw, 50px); }
:lang(zh) h1, :lang(zh) h2, .home:lang(zh) h1, .home:lang(zh) h2 { letter-spacing: 0; line-height: 1.2; }
p { font-size: 18px; line-height: 1.55; color: var(--cp-ink-2); text-wrap: pretty; }

.hero { padding: 88px 0 56px; text-align: center; }
.lead { max-width: 640px; text-wrap: balance; margin: 24px auto 0; font-size: 21px; line-height: 1.5; }
.actions { display: flex; flex-wrap: wrap; gap: 16px 28px; align-items: center; justify-content: center; margin-top: 32px; }
.badge { display: inline-block; border-radius: 9px; }
.badge img { display: block; width: auto; height: 50px; }
.more, .links a, dd a { font-weight: 500; color: var(--vp-c-text-1); text-decoration: underline; text-decoration-color: var(--cp-line); text-decoration-thickness: 1.5px; text-underline-offset: 6px; }
.more { padding: 12px 0; font-size: 18px; }
.more:hover, .links a:hover, dd a:hover { text-decoration-color: currentColor; }
.need { margin-top: 20px; font-size: 15px; }

.film { overflow: hidden; aspect-ratio: 16 / 9; border-radius: 28px; background: #0a0a0b; scroll-margin-top: 88px; }
.film button { position: relative; display: block; width: 100%; height: 100%; cursor: pointer; }
.film img, .film video { display: block; width: 100%; height: 100%; object-fit: cover; }
.play { position: absolute; bottom: 24px; left: 24px; display: flex; gap: 10px; align-items: center; height: 48px; padding: 0 22px 0 18px; border-radius: 24px; background: #f5f5f6; color: #0d0d0f; font-size: 16px; font-weight: 500; transition: background-color 0.2s; }
.play svg { width: 18px; fill: currentColor; }
.film button:hover .play { background: #ffffff; }
.film button:focus-visible { outline: 3px solid var(--cp-signal); outline-offset: -3px; border-radius: 28px; }

section { margin-top: 128px; }
.split { display: grid; grid-template-columns: 5fr 6fr; gap: 72px; align-items: center; }
.flip .words { order: 2; }
.flip { grid-template-columns: 6fr 5fr; }
.words p { max-width: 46ch; margin-top: 20px; }
.words p + p { margin-top: 14px; }

.stage { position: relative; display: flex; justify-content: center; height: 640px; overflow: hidden; padding-top: 56px; border-radius: 28px; background: var(--cp-panel); }
.stage.low { align-items: flex-end; padding: 0 0 56px; }
.phone { position: relative; flex: none; align-self: flex-start; width: 336px; padding: 9px; border-radius: 58px; background: #050506; box-shadow: 0 0 0 1.5px #6a6a70, 0 0 0 4px #26262a, 0 24px 60px rgba(0, 0, 0, 0.28); }
.low .phone { align-self: flex-end; }
.phone img, .phone video { display: block; width: 100%; height: auto; border-radius: 49px; }
.phone::after { position: absolute; top: 20px; left: 50%; width: 92px; height: 27px; margin-left: -46px; border-radius: 14px; background: #000; content: ''; }
.arcs { position: absolute; top: 50%; left: 50%; width: 860px; margin: -430px 0 0 -430px; fill: none; }
.arcs circle { stroke: var(--cp-arc); stroke-width: 20; stroke-dasharray: 288 72; transform: rotate(36deg); transform-origin: center; }
.arcs .live { stroke: var(--cp-signal); stroke-width: 5; stroke-linecap: round; stroke-dasharray: 96 264; transform: rotate(150deg); }

.wide .words { max-width: 720px; }
.pad { margin-top: 44px; padding: 14px; border-radius: 34px; background: #050506; box-shadow: 0 0 0 1.5px #6a6a70, 0 0 0 4px #26262a, 0 24px 60px rgba(0, 0, 0, 0.22); }
.pad img { display: block; width: 100%; height: auto; border-radius: 21px; }

ol { margin: 28px 0 0; padding: 0; list-style: none; counter-reset: step; }
li { position: relative; padding: 0 0 26px 48px; counter-increment: step; }
li::before { position: absolute; top: -1px; left: 0; width: 30px; height: 30px; border: 1.5px solid var(--cp-line); border-radius: 50%; font-size: 15px; font-weight: 500; line-height: 27px; text-align: center; content: counter(step); }
h3 { font-size: 19px; font-weight: 600; line-height: 1.45; }
li p { margin-top: 4px !important; font-size: 17px; }
li code { display: block; margin-top: 12px; padding: 12px 16px; border-radius: 10px; background: var(--cp-panel); color: var(--vp-c-text-1); font-family: var(--vp-font-family-mono); font-size: 14px; line-height: 1.6; white-space: normal; overflow-wrap: anywhere; }
.links { display: flex; flex-wrap: wrap; gap: 12px 24px; }
.links a { font-size: 16px; }

dl { margin: 32px 0 0; border-top: 1px solid var(--cp-line); }
dl > div { display: grid; grid-template-columns: 5fr 7fr; gap: 24px; padding: 22px 0; border-bottom: 1px solid var(--cp-line); }
dt { font-size: 19px; font-weight: 600; line-height: 1.45; }
dd { display: grid; grid-template-columns: 72px 1fr auto; gap: 24px; align-items: baseline; margin: 0; font-size: 17px; line-height: 1.5; }
dd b { font-weight: 500; font-variant-numeric: tabular-nums; }
dd span { color: var(--cp-ink-2); }

.end { text-align: center; }
.end > img { margin: 0 auto 24px; }
.end .badge { margin-top: 28px; }
.end p { margin-top: 24px; font-size: 16px; }
.end .links { justify-content: center; margin-top: 14px; }

a:focus-visible { outline: 3px solid var(--cp-signal); outline-offset: 4px; border-radius: 6px; }

@media (max-width: 860px) {
  .home { padding: 0 20px 72px; }
  .hero { padding: 52px 0 40px; }
  .lead { font-size: 19px; }
  .film, .film button:focus-visible { border-radius: 18px; }
  .film { margin: 0 -8px; }
  .play { bottom: 12px; left: 12px; height: 44px; font-size: 15px; }
  section { margin-top: 88px; }
  .split, .flip { grid-template-columns: minmax(0, 1fr); gap: 32px; }
  .flip .words { order: 0; }
  .stage { height: 540px; padding-top: 40px; border-radius: 22px; }
  .stage.low { padding-bottom: 40px; }
  .phone { width: 288px; border-radius: 50px; }
  .phone img, .phone video { border-radius: 42px; }
  .phone::after { top: 17px; width: 78px; height: 23px; margin-left: -39px; }
  .pad { margin: 32px -8px 0; padding: 7px; border-radius: 18px; }
  .pad img { border-radius: 12px; }
  dl > div { grid-template-columns: 1fr; gap: 6px; }
  dd { grid-template-columns: 52px 1fr; gap: 6px 12px; }
  dd a { grid-column: 2; }
}
</style>
