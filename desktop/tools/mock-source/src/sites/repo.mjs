// repo.jfox-mock.test: the plugin repository and the subtitle fixtures.
import fs from 'node:fs';
import path from 'node:path';
import { createRoutes } from '../http-util.mjs';

const SUBTITLE_TYPES = { '.srt': 'application/x-subrip; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.json': 'application/json; charset=utf-8' };

export function createRepoHandler(repository, mediaDir) {
  const routes = createRoutes();

  routes.get('/index.json', (c) => {
    c.mark('repo-index', { repoStage: c.state.flags.repoStage });
    c.json(200, repository.index(c.state.flags.repoStage));
  });
  routes.get('/other/index.json', (c) => {
    c.mark('repo-other-index');
    c.json(200, repository.otherIndex());
  });
  routes.get(/^\/plugins\/([A-Za-z0-9_.-]{1,80}\.js)$/, (c, m) => {
    const plugin = repository.files.get(m[1]);
    c.mark('repo-plugin', { plugin: m[1] });
    if (!plugin) return c.json(404, { error: 'not-found' });
    c.send(200, { 'content-type': 'text/javascript; charset=utf-8' }, plugin.bytes);
  });

  // The subtitle fixture of the test clip, as plain files.
  const subsDir = path.join(mediaDir, 'subs');
  // "._name" sidecars of exFAT volumes are not fixtures.
  const subtitleFiles = () => fs.readdirSync(subsDir).filter((name) => !name.startsWith('.') && path.extname(name) in SUBTITLE_TYPES).sort();
  routes.get('/subtitles/index.json', (c) => {
    c.mark('repo-subtitles-index');
    c.json(200, { files: subtitleFiles().map((name) => ({ name, url: `https://${c.host}/subtitles/${name}` })) });
  });
  routes.get(/^\/subtitles\/([A-Za-z0-9_.-]{1,80})$/, (c, m) => {
    c.mark('repo-subtitle');
    if (!subtitleFiles().includes(m[1])) return c.json(404, { error: 'not-found' });
    c.send(200, { 'content-type': SUBTITLE_TYPES[path.extname(m[1])] }, fs.readFileSync(path.join(subsDir, m[1])));
  });

  return routes.dispatch;
}
