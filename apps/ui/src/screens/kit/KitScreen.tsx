import { hasFlag } from '@jfox/subtitle-core';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { ControlBar, ControlBarSpace } from '../../components/ControlBar';
import { CopyField } from '../../components/CopyField';
import { Cover } from '../../components/Cover';
import { Dialog, Drawer, Sheet } from '../../components/Dialog';
import { DialogueBand, type BandHover } from '../../components/DialogueBand';
import { EmptyState } from '../../components/EmptyState';
import { EpisodeList, EpisodeRow } from '../../components/EpisodeRow';
import { Field, TextArea } from '../../components/Field';
import { FileDrop } from '../../components/FileDrop';
import { FloatingTip } from '../../components/FloatingTip';
import { IconButton } from '../../components/IconButton';
import { Kbd } from '../../components/Kbd';
import { LineList, LineRow } from '../../components/LineRow';
import { MenuButton } from '../../components/Menu';
import { MetaLine } from '../../components/MetaLine';
import { Notice } from '../../components/Notice';
import { Panel } from '../../components/Panel';
import { PasscodeInput } from '../../components/PasscodeInput';
import { Popover } from '../../components/Popover';
import { Progress, Spinner } from '../../components/Progress';
import { QrCode } from '../../components/QrCode';
import { Row } from '../../components/Row';
import { SearchField } from '../../components/SearchField';
import { SectionHeader } from '../../components/SectionHeader';
import { Segmented } from '../../components/Segmented';
import { Select } from '../../components/Select';
import { Grid, Shelf } from '../../components/Shelf';
import { Skeleton } from '../../components/Skeleton';
import { Slider } from '../../components/Slider';
import { StatusDot } from '../../components/StatusDot';
import { Stepper } from '../../components/Stepper';
import { Steps } from '../../components/Steps';
import { Tabs } from '../../components/Tabs';
import { TitleCard } from '../../components/TitleCard';
import { TitleList, TitleRow } from '../../components/TitleRow';
import { useToast } from '../../components/Toast';
import { Toggle } from '../../components/Toggle';
import { Token } from '../../components/Token';
import { Tooltip } from '../../components/Tooltip';
import { fixtureSummary, getFixtureCatalog } from '../../data/fixtures/catalog';
import type { FilterToken } from '../../data/types';
import { Glyph, Icon, iconNames } from '../../design/icons';
import { describeToken, formatClock, formatOffset } from '../../i18n/format';
import { href } from '../../lib/routes';
import { Page } from '../../shell/Page';
import styles from './KitScreen.module.css';

/** A glyph drawn in this folder with <Glyph>: how a screen adds an icon of its own. */
function LocalGlyph({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M4 14.5 8 9l3 3.5L16 5.5" />
      <path d="M12.5 5.500H16V9" />
    </Glyph>
  );
}

/*
 * Internal gallery of the design system (#/_kit). Not linked from the product
 * and not a product screen: its headings are for engineers and stay in
 * English. Every primitive and product component is shown here in its states,
 * including the phase 2 cases: an episodic title, one with no code, no
 * metadata and no band, and portrait covers.
 */
export default function KitScreen() {
  const toast = useToast();
  const catalog = useMemo(() => getFixtureCatalog(), []);
  const demo = fixtureSummary('JFX-204');
  const demoPack = catalog.packages.get('JFX-204')!;
  const noSubtitles = fixtureSummary('JFX-251');
  const series = catalog.records.get('ani-yoru-no-eki')!;
  const sparse = fixtureSummary('ani-hoshikuzu');
  const [mode, setMode] = useState('zhja');
  const [tab, setTab] = useState('titles');
  const [on, setOn] = useState(true);
  const [following, setFollowing] = useState(true);
  const [language, setLanguage] = useState('zh');
  const [sort, setSort] = useState('newest');
  const [offset, setOffset] = useState(2400);
  const [volume, setVolume] = useState(0.6);
  const [query, setQuery] = useState('');
  const [passcode, setPasscode] = useState('25');
  const [position, setPosition] = useState(2_568_400);
  const [hover, setHover] = useState<BandHover | null>(null);
  const [dialog, setDialog] = useState<'dialog' | 'sheet' | 'drawer' | null>(null);
  const [popover, setPopover] = useState(false);
  const popoverAnchor = useRef<HTMLButtonElement>(null);
  const [tokens, setTokens] = useState<FilterToken[]>([
    { type: 'releasedFrom', year: 2024 },
    { type: 'genre', value: '剧情' },
    { type: 'subtitleLanguage', value: 'zh' },
  ]);
  const lines = demoPack.cues.slice(8, 13);
  const hoverCue = hover ? demoPack.cues.find((cue) => cue.start <= hover.timeMs && cue.end > hover.timeMs) : undefined;

  return (
    <Page title="Kit" backdrop={demo.cover}>
      <Block title="Button" id="kit-button">
        <Button variant="primary" size="lg" icon="play">
          继续播放
        </Button>
        <Button variant="primary">播放</Button>
        <Button icon="refresh">立即同步</Button>
        <Button>取消</Button>
        <Button icon={following ? 'check' : 'plus'} aria-pressed={following} onClick={() => setFollowing(!following)}>
          {following ? '已关注' : '关注'}
        </Button>
        <Button icon={LocalGlyph}>本页的图标</Button>
        <Button variant="primary" disabled>
          播放
        </Button>
        <Button disabled>取消</Button>
        <Button busy busyLabel="正在检查">
          检查
        </Button>
      </Block>

      <Block title="IconButton, Tooltip">
        <IconButton size="lg" icon="bookmark" label="收藏" />
        <IconButton icon="info" label="作品页" />
        <IconButton icon="incognito" label="无痕模式" pressed />
        <IconButton size="sm" icon="close" label="关闭" />
        <IconButton icon="info" label="作品页" disabled />
        <IconButton variant="plain" icon="previousLine" label="上一句" />
        <IconButton variant="plain" icon="pause" label="暂停" />
        <IconButton variant="plain" icon="nextLine" label="下一句" />
        <IconButton variant="plain" icon="list" label="台词" pressed />
        <IconButton variant="plain" size="sm" icon="more" label="更多" />
        <Tooltip label="工具提示" side="right">
          <Button>Tooltip</Button>
        </Tooltip>
      </Block>

      <Block title="Segmented, Tabs">
        <Segmented
          label="字幕语言"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'zhja', label: '中日' },
            { value: 'zh', label: '中文' },
            { value: 'en', label: 'English' },
            { value: 'ja', label: '日本語' },
            { value: 'off', label: '关' },
          ]}
        />
        <Segmented
          glass
          size="sm"
          label="内容类型"
          value={mode === 'zh' ? 'animation' : 'live-action'}
          onChange={(value) => setMode(value === 'animation' ? 'zh' : 'zhja')}
          options={[
            { value: 'live-action', label: '真人' },
            { value: 'animation', label: '动漫' },
          ]}
        />
        <Tabs
          label="结果"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'titles', label: '作品', count: 6 },
            { value: 'lines', label: '台词', count: 12 },
            { value: 'none', label: '停用', disabled: true },
          ]}
        />
      </Block>

      <Block title="Field, TextArea, SearchField, Select, Stepper, Toggle, Slider, Token" id="kit-fields">
        <div className={styles.column}>
          <Field label="来源地址" placeholder="粘贴来源的地址" hint="以 http 或 https 开头" />
          <Field label="来源地址" defaultValue="ftp://example" error="这个地址打不开" />
          <Field label="来源地址" defaultValue="不可编辑" disabled />
          <TextArea label="备注" placeholder="写点什么" />
        </div>
        <div className={styles.column}>
          <SearchField label="搜索" placeholder="搜这部片里的台词" value={query} onChange={setQuery} hint="⌘K" />
          <SearchField
            label="搜索"
            placeholder="搜这部片里的台词"
            value={query}
            onChange={setQuery}
            glass={false}
            size="lg"
          />
          <div className={styles.line}>
            <Select
              label="主字幕"
              value={language}
              onChange={setLanguage}
              options={[
                { value: 'zh', label: '中文' },
                { value: 'en', label: 'English' },
                { value: 'ja', label: '日本語' },
              ]}
            />
            <Stepper
              label="偏移"
              value={offset}
              onChange={setOffset}
              step={500}
              min={-10_000}
              max={10_000}
              format={formatOffset}
            />
            <Toggle label="封面模糊" checked={on} onChange={setOn} />
            <Toggle label="停用" checked={false} onChange={() => undefined} disabled />
          </div>
          <div className={styles.line}>
            <Icon name="volume" />
            <Slider label="音量" value={volume} onChange={setVolume} valueText={`${Math.round(volume * 100)}%`} />
            <Slider label="停用" value={0.3} onChange={() => undefined} disabled />
          </div>
          <div className={styles.line}>
            {tokens.map((token) => (
              <Token
                key={JSON.stringify(token)}
                label={describeToken(token)}
                onRemove={() => setTokens((list) => list.filter((item) => item !== token))}
              />
            ))}
            <Token label={describeToken({ type: 'person', value: '声优甲' }, 'animation')} />
          </div>
        </div>
      </Block>

      <Block title="Menu, Popover" id="kit-menu">
        <MenuButton
          label="排序"
          text={sort === 'newest' ? '最新' : sort === 'dialogue' ? '对白最多' : '最相关'}
          icon="sort"
          onSelect={setSort}
          items={[
            { value: 'relevance', label: '最相关', checked: sort === 'relevance' },
            { value: 'newest', label: '最新', checked: sort === 'newest' },
            { value: 'dialogue', label: '对白最多', checked: sort === 'dialogue' },
          ]}
        />
        <MenuButton
          label="更多操作"
          onSelect={(value) => toast(value)}
          items={[
            { value: '收藏', label: '收藏', icon: 'bookmark' },
            { value: '作品页', label: '作品页', icon: 'info' },
            'separator',
            { value: '从记录里移除', label: '从记录里移除', icon: 'trash' },
            { value: '停用', label: '停用的一项', icon: 'lock', disabled: true },
          ]}
        />
        <MenuButton
          label="播放速度"
          icon="speed"
          variant="glass"
          onSelect={() => undefined}
          items={[
            { value: '0.75', label: '0.75×', checked: false },
            { value: '1', label: '1×', detail: '正常', checked: true },
            { value: '1.5', label: '1.5×', checked: false },
          ]}
        />
        <MenuButton
          label="更多操作"
          size="sm"
          align="end"
          onSelect={(value) => toast(value)}
          items={[
            { value: '立即检查', label: '立即检查', icon: 'refresh' },
            { value: '移除', label: '移除', icon: 'trash' },
          ]}
        />
        <Button ref={popoverAnchor} aria-expanded={popover} onClick={() => setPopover(!popover)}>
          Popover
        </Button>
        <Popover open={popover} onClose={() => setPopover(false)} anchor={popoverAnchor} label="字幕偏移">
          <div className={styles.stack}>
            <Stepper label="偏移" value={offset} onChange={setOffset} step={500} format={formatOffset} />
            <Button onClick={() => setOffset(0)}>恢复自动</Button>
          </div>
        </Popover>
      </Block>

      <Block title="Panel, Row, StatusDot, Notice, Avatar">
        <Panel title="视频来源" padding="none" className={styles.panel}>
          <Row
            leading={<StatusDot tone="ok" />}
            title="来源 A"
            detail="正常，12 分钟前检查过"
            trailing={<Toggle label="启用来源 A" checked={on} onChange={setOn} />}
          />
          <Row
            leading={<StatusDot tone="attention" />}
            title="来源 B"
            detail="需要验证"
            trailing={<Button>打开验证窗口</Button>}
          />
          <Row
            leading={<StatusDot tone="idle" />}
            title="来源 C"
            detail="已停用"
            trailing={<Toggle label="启用来源 C" checked={false} onChange={() => undefined} />}
          />
          <Row
            leading={<Icon name="settings" />}
            title="设置"
            href="#/settings"
            trailing={<Icon name="chevronRight" size={16} />}
          />
          <Row
            leading={<Avatar name="演员甲" />}
            title="演员甲"
            detail="3 部作品"
            href="#/find?q=演员甲"
            actions={<IconButton variant="plain" size="sm" icon="close" label="取消关注" />}
          />
          <Row
            leading={<Avatar name="夜话系列" shape="square" />}
            title="夜话系列"
            onClick={() => undefined}
            selected
          />
          <Row title="停用的一行" onClick={() => undefined} disabled />
        </Panel>
        <div className={styles.column}>
          <Notice title="来源 B 需要验证" action={<Button>打开验证窗口</Button>} />
          <Notice tone="error" title="来源 C 连接不上" detail="上次成功是昨天 21:40" action={<Button>重试</Button>} />
          <Notice tone="ok" title="导入了 412 句" detail="跳过了 2 句没有时间轴的" />
          <Notice tone="idle" icon="incognito" title="无痕模式" action={<Button>关闭</Button>} />
          <Panel title="同步">
            <div className={styles.stack}>
              <StatusDot tone="ok" label="正常" />
              <StatusDot tone="attention" label="需要验证" />
              <StatusDot tone="error" label="连接不上" />
              <StatusDot tone="idle" label="已停用" />
              <StatusDot tone="busy" label="正在同步" />
            </div>
          </Panel>
        </div>
      </Block>

      <Block title="Progress, Spinner, Skeleton, Dialog, Sheet, Drawer, Toast">
        <div className={styles.column}>
          <Progress value={0.42} />
          <Progress value={null} />
          <div className={styles.line}>
            <Spinner />
            <Spinner size={20} label="正在检查" />
            <Button onClick={() => setDialog('dialog')}>Dialog</Button>
            <Button onClick={() => setDialog('sheet')}>Sheet</Button>
            <Button onClick={() => setDialog('drawer')}>Drawer</Button>
            <Button
              onClick={() => toast({ message: '已从记录里移除', action: { label: '撤销', onAction: () => undefined } })}
            >
              Toast
            </Button>
          </div>
        </div>
        <div className={styles.column}>
          <Skeleton ratio="2 / 3" radius="lg" width={120} />
          <Skeleton width={160} />
          <Skeleton width={90} height={12} />
        </div>
      </Block>

      <Block title="QrCode, CopyField, Steps, PasscodeInput, FileDrop, EmptyState, Kbd" id="kit-pairing">
        <QrCode value="http://192.168.1.23:8787/#/?pair=demo" />
        <div className={styles.column}>
          <CopyField label="手机上输入的地址" value="http://192.168.1.23:8787" />
          <Steps steps={['手机连上同一个 Wi-Fi', '用相机扫二维码', '在电脑上点“允许这台手机”']} done={1} />
          <PasscodeInput label="密码" value={passcode} onChange={setPasscode} />
          <div className={styles.line}>
            <Kbd>⌘K</Kbd>
            <Kbd>Space</Kbd>
            <Kbd>← →</Kbd>
          </div>
        </div>
        <div className={styles.column}>
          <FileDrop
            accept={['.srt', '.vtt']}
            hint=".srt 或 .vtt"
            onFiles={(files) => toast(files[0]!.name)}
            onReject={() => toast('不支持这种文件')}
          />
          <EmptyState size="inline" icon="library" title="还没有收藏" action={<Button>去找片</Button>} />
          <EmptyState size="section" icon="person" title="还没有关注" action={<Button>去找片</Button>} />
          <div>
            <Row flush leading={<Icon name="phone" />} title="我的手机" detail="今天 21:40 用过" />
            <Row flush leading={<Icon name="phone" />} title="客厅的平板" detail="2 分钟前扫码" />
          </div>
        </div>
      </Block>

      <Block title="Cover: 2:3 poster (the default), row thumbnail, 16:9 still, square" id="kit-covers">
        <div className={styles.covers}>
          <Cover cover={demo.cover} seed={demo.id} />
          <Cover cover={demo.cover} seed={demo.id} radius="xs" className={styles.thumb} />
          <Cover cover={demo.cover} seed={demo.id} ratio="16 / 9" radius="md" className={styles.still} />
          <Cover cover={demo.cover} seed={demo.id} ratio="1 / 1" radius="sm" className={styles.thumb} />
        </div>
      </Block>

      <Block title="Cover: every fixture title (the last has no palette: derived from its id)">
        <div className={styles.covers}>
          {[...catalog.records.values()].map((record) => (
            <Cover key={record.id} cover={record.cover} seed={record.id} />
          ))}
        </div>
      </Block>

      <Block title="DialogueBand: sm, md, lg, xl with ticks and readout, seek, episodes, empty" id="kit-band">
        <div className={styles.bands}>
          <DialogueBand band={demo.subtitles?.band} durationMs={demo.subtitles?.durationMs} />
          <DialogueBand
            size="md"
            band={demo.subtitles?.band}
            durationMs={demo.subtitles?.durationMs}
            positionMs={position}
          />
          <DialogueBand size="lg" band={demo.subtitles?.band} durationMs={demo.subtitles?.durationMs} />
          <DialogueBand
            size="xl"
            ticks
            readout
            label="对白分布"
            band={demo.subtitles?.band}
            durationMs={demo.subtitles?.durationMs}
            positionMs={position}
            onSeek={setPosition}
          />
          <DialogueBand
            size="seek"
            label="播放进度"
            band={demo.subtitles?.band}
            durationMs={demo.subtitles?.durationMs}
            positionMs={position}
            onSeek={setPosition}
            onHover={setHover}
          />
          {hover && (
            <FloatingTip x={hover.rect.left + hover.x} y={hover.rect.top} variant="card">
              <span className="num">{formatClock(hover.timeMs)}</span>
              {hoverCue && <div lang="ja">{hoverCue.text.ja}</div>}
              {hoverCue && <div>{hoverCue.text.zh}</div>}
            </FloatingTip>
          )}
          <DialogueBand band={null} durationMs={null} coverage={series.coverage} />
          <DialogueBand
            size="lg"
            band={null}
            durationMs={null}
            coverage={fixtureSummary('ani-fuyu-no-hikari').coverage}
          />
          <DialogueBand band={null} durationMs={null} />
          <DialogueBand size="lg" band={null} durationMs={null} emptyLabel />
        </div>
      </Block>

      <Block title="MetaLine">
        <div className={styles.stack}>
          <MetaLine items={[{ text: 'JFX-204', numeric: true }, '演员甲', '夜话系列']} />
          <MetaLine
            separator="dot"
            size="sm"
            items={[{ text: '第 3 集', numeric: true }, null, '声优甲、声优乙', '', { text: '24 分钟', numeric: true }]}
          />
        </div>
      </Block>

      <section className={styles.block} id="kit-lines">
        <SectionHeader title="LineRow in LineList, Highlight" level={3} />
        <div className={styles.narrow}>
          <LineList label="台词">
            {lines.map((cue, i) => (
              <LineRow
                key={cue.start}
                startMs={cue.start}
                text={cue.text}
                unclear={hasFlag(cue, 'unclear')}
                current={i === 1}
                ranges={i === 0 ? { zh: [[0, 2]], ja: [[0, 3]] } : undefined}
                onClick={() => setPosition(cue.start)}
              />
            ))}
            <LineRow
              startMs={551_200}
              text={{ zh: '好久不见。', ja: 'お久しぶりです。' }}
              context="夜之车站 · 第 3 集"
              href={href.play(series.id, { episode: 'ep-03', startMs: 551_200 })}
              ranges={{ zh: [[0, 4]] }}
            />
          </LineList>
        </div>
      </section>

      <section className={styles.block} id="kit-episodes">
        <SectionHeader title="EpisodeRow in EpisodeList" level={3} />
        <EpisodeList label="剧集">
          {series.episodes.slice(0, 5).map((episode, i) => (
            <EpisodeRow
              key={episode.id}
              episode={episode}
              to={href.play(series.id, { episode: episode.id })}
              progress={
                i < 2
                  ? { positionMs: 1_440_000, completed: true }
                  : i === 2
                    ? { positionMs: 551_200, completed: false }
                    : null
              }
              current={i === 2}
            />
          ))}
          <EpisodeRow
            episode={catalog.records.get('ani-tsuki-no-yubin')!.episodes[0]!}
            to={href.play('ani-tsuki-no-yubin', { episode: 'sp-01' })}
          />
        </EpisodeList>
      </section>

      <section className={styles.block} id="kit-controls">
        <SectionHeader title="ControlBar (player chrome, over the picture)" level={3} />
        <div className={styles.stage}>
          <Cover cover={demo.cover} seed="stage" ratio="16 / 9" radius="lg" />
          <ControlBar shape="panel" className={styles.controls}>
            <DialogueBand
              size="seek"
              label="播放进度"
              className={styles.seek}
              band={demo.subtitles?.band}
              durationMs={demo.subtitles?.durationMs}
              positionMs={position}
              onSeek={setPosition}
            />
            <IconButton variant="plain" icon="previousLine" label="上一句" />
            <IconButton variant="plain" icon="play" label="播放" />
            <IconButton variant="plain" icon="nextLine" label="下一句" />
            <span className={`${styles.clock} num`}>{formatClock(position)} / 01:58:00</span>
            <ControlBarSpace />
            <MenuButton
              glass
              label="字幕语言"
              icon="subtitles"
              side="top"
              align="end"
              onSelect={() => undefined}
              items={[
                { value: 'zhja', label: '中日', checked: true },
                { value: 'zh', label: '中文', checked: false },
                { value: 'off', label: '关', checked: false },
              ]}
            />
            <IconButton variant="plain" icon="list" label="台词" />
            <IconButton variant="plain" icon="fullscreen" label="全屏" />
          </ControlBar>
        </div>
      </section>

      <section className={styles.block} id="kit-cards">
        <SectionHeader title="TitleCard in Shelf: full, no note, no subtitles, bare" level={3} />
        <Shelf>
          <TitleCard title={demo} note="和你收藏的 JFX-188 同属夜话系列" positionMs={position} />
          <TitleCard title={fixtureSummary('JFX-231')} />
          <TitleCard title={noSubtitles} note="演员戊 · 11 月 28 日" />
          <TitleCard title={noSubtitles} />
          <TitleCard
            title={{
              ...noSubtitles,
              id: 'bare',
              code: null,
              name: {},
              runtimeMinutes: null,
              cover: { palette: null, imageUrl: null },
            }}
          />
        </Shelf>
      </section>

      <section className={styles.block} id="kit-animation">
        <SectionHeader title="Phase 2: animation in a Shelf (series, full series, film, specials, sparse)" level={3} />
        <Shelf coverRatio="2 / 3">
          <TitleCard title={fixtureSummary('ani-yoru-no-eki')} note="你关注了声优甲" />
          <TitleCard title={fixtureSummary('ani-natsu-no-oto')} />
          <TitleCard title={fixtureSummary('ani-kaze-no-machi')} note="和《夜之车站》同样是夜晚题材" />
          <TitleCard title={fixtureSummary('ani-tsuki-no-yubin')} />
          <TitleCard title={sparse} />
        </Shelf>
      </section>

      <section className={styles.block} id="kit-rows">
        <SectionHeader title="TitleRow in TitleList: ranked, with actions, animation" level={3} />
        <TitleList ordered>
          <TitleRow rank={1} title={demo} positionMs={position} />
          <TitleRow rank={2} title={noSubtitles} />
          <TitleRow rank={3} title={fixtureSummary('ani-yoru-no-eki')} />
          <TitleRow rank={4} title={sparse} />
          <TitleRow rank={5} title={fixtureSummary('JFX-209')} detail="新增 English 字幕" trailing="今天" />
        </TitleList>
        <TitleList>
          <TitleRow
            title={fixtureSummary('JFX-117')}
            trailing="12 月 9 日"
            actions={
              <>
                <IconButton variant="plain" size="sm" icon="close" label="从记录里移除" />
                <MenuButton
                  label="更多操作"
                  size="sm"
                  align="end"
                  onSelect={() => undefined}
                  items={[{ value: 'a', label: '作品页', icon: 'info' }]}
                />
              </>
            }
          />
        </TitleList>
      </section>

      <section className={styles.block}>
        <SectionHeader title="Shelf with more cards than fit" level={3} />
        <Shelf>
          {[...catalog.records.values()]
            .filter((record) => record.kind === 'live-action')
            .map((record) => (
              <TitleCard key={record.id} title={fixtureSummary(record.id)} />
            ))}
        </Shelf>
      </section>

      <section className={styles.block} id="kit-stills">
        <SectionHeader title="Shelf of stills (16:9)" level={3} />
        <Shelf coverRatio="16 / 9">
          {(catalog.records.get(demo.id)?.stills ?? []).map((still, i) => (
            <Cover key={i} cover={still} seed={`${demo.id}:still:${i}`} ratio="16 / 9" radius="md" />
          ))}
        </Shelf>
      </section>

      <section className={styles.block} id="kit-grid">
        <SectionHeader title="Grid (the columns of a Shelf)" level={3} />
        <Grid>
          {[...catalog.records.values()].slice(0, 7).map((record) => (
            <TitleCard key={record.id} title={fixtureSummary(record.id)} />
          ))}
        </Grid>
      </section>

      <Block title="Icon" id="kit-icons">
        <div className={styles.icons}>
          {iconNames.map((name) => (
            <span key={name} className={styles.icon}>
              <Icon name={name} size={20} />
              <code>{name}</code>
            </span>
          ))}
        </div>
      </Block>

      <Dialog
        open={dialog === 'dialog'}
        onClose={() => setDialog(null)}
        title="移除这台手机？"
        actions={
          <>
            <Button onClick={() => setDialog(null)}>取消</Button>
            <Button variant="primary" onClick={() => setDialog(null)}>
              移除
            </Button>
          </>
        }
      >
        移除后，它需要重新扫码才能访问。
      </Dialog>
      <Sheet open={dialog === 'sheet'} onClose={() => setDialog(null)} title="更多">
        <Row
          leading={<Icon name="sources" />}
          title="来源"
          href="#/sources"
          trailing={<Icon name="chevronRight" size={16} />}
        />
        <Row
          leading={<Icon name="phone" />}
          title="手机访问"
          href="#/phone"
          trailing={<Icon name="chevronRight" size={16} />}
        />
      </Sheet>
      <Drawer open={dialog === 'drawer'} onClose={() => setDialog(null)} title="台词">
        <LineList>
          {demoPack.cues.slice(0, 12).map((cue) => (
            <LineRow
              key={cue.start}
              startMs={cue.start}
              text={cue.text}
              unclear={hasFlag(cue, 'unclear')}
              onClick={() => setPosition(cue.start)}
            />
          ))}
        </LineList>
      </Drawer>
    </Page>
  );
}

function Block({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className={styles.block} id={id}>
      <SectionHeader title={title} level={3} />
      <div className={styles.row}>{children}</div>
    </section>
  );
}
