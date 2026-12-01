# -*- coding: utf-8 -*-
import subprocess
import os
import sys

def deploy():
    repo_dir = os.path.dirname(os.path.abspath(__file__))
    build_dir = os.path.join(repo_dir, 'web_live_build')
    
    # Locate wrangler: env override, a portable install, or whatever is on PATH.
    import shutil
    candidate_tools = [
        os.environ.get('WATCHVIBE_NODE_DIR', ''),
        os.path.join(repo_dir, 'tools', 'nodejs'),
        r'D:\tools\nodejs',
        r'C:\Users\USER\.gemini\antigravity\scratch\tools\nodejs',
    ]
    tools_dir = next((d for d in candidate_tools if d and os.path.exists(os.path.join(d, 'wrangler.cmd'))), None)
    wrangler_cmd = os.path.join(tools_dir, 'wrangler.cmd') if tools_dir else (shutil.which('wrangler') or shutil.which('wrangler.cmd'))
    if not wrangler_cmd:
        print("[ERROR] wrangler not found. Install it (npm i -g wrangler) or set WATCHVIBE_NODE_DIR.")
        sys.exit(1)
    env_file = os.path.join(repo_dir, '.env')

    # Rebuild the compiled Tailwind CSS (web_live_build/tailwind.css) so deploys never ship stale styles.
    npm_cmd = os.path.join(tools_dir, 'npm.cmd') if tools_dir and os.path.exists(os.path.join(tools_dir, 'npm.cmd')) else shutil.which('npm')
    if npm_cmd and os.path.isdir(os.path.join(repo_dir, 'node_modules')):
        build_env = os.environ.copy()
        if tools_dir:
            build_env['PATH'] = tools_dir + ';' + build_env.get('PATH', '')
        b = subprocess.run([npm_cmd, 'run', 'build:css'], cwd=repo_dir, env=build_env, text=True,
                           encoding='utf-8', errors='replace', capture_output=True)
        if b.returncode != 0:
            print('[ERROR] CSS build failed:\n' + (b.stdout or '') + (b.stderr or ''))
            sys.exit(b.returncode)
        print('[WatchVibe CLI] Tailwind CSS rebuilt.')
    else:
        print('[WARN] node_modules missing; skipping CSS build (run `npm install` once). Using existing tailwind.css.')

    # Put the stylesheet's content hash into every address that points at it, so an old cached copy can never be paired with a newer page.
    st = subprocess.run([sys.executable, os.path.join(repo_dir, 'scripts', 'stamp_css.py')], text=True,
                        encoding='utf-8', errors='replace', capture_output=True)
    print((st.stdout or '').strip())
    if st.returncode != 0:
        print('[ERROR] stamping tailwind.css failed:\n' + (st.stderr or ''))
        sys.exit(st.returncode)

    # Build the crawlable film pages, "best of" lists, sitemaps and robots.txt from the catalogue, and check them. A failed check stops the deploy.
    node_cmd = os.path.join(tools_dir, 'node.exe') if tools_dir and os.path.exists(os.path.join(tools_dir, 'node.exe')) else shutil.which('node')
    if not node_cmd:
        print('[ERROR] node not found (needed to build the SEO pages).')
        sys.exit(1)
    # The app downloads catalog_x.json, the small copy of catalog_extra.json; --check proves it expands back to the same films. A mismatch stops the deploy.
    c = subprocess.run([node_cmd, os.path.join(repo_dir, 'scripts', 'compact_extra.mjs'), '--check'], cwd=repo_dir, text=True, encoding='utf-8', errors='replace', capture_output=True)
    print((c.stdout or '').strip())
    if c.returncode != 0:
        print('[ERROR] compact_extra.mjs failed:\n' + (c.stderr or ''))
        sys.exit(c.returncode)
    for script in ('build_seo.mjs', 'check_seo.mjs'):
        r = subprocess.run([node_cmd, os.path.join(repo_dir, 'scripts', script)], cwd=repo_dir, text=True, encoding='utf-8', errors='replace', capture_output=True)
        print((r.stdout or '').strip())
        if r.returncode != 0:
            print('[ERROR] ' + script + ' failed:\n' + (r.stderr or ''))
            sys.exit(r.returncode)

    # Minified copy of the site (dist/): smaller to download, faster to parse, and the code is no longer readable in the browser's developer tools.
    d = subprocess.run([node_cmd, os.path.join(repo_dir, 'scripts', 'build_dist.mjs')], cwd=repo_dir, text=True, encoding='utf-8', errors='replace', capture_output=True)
    print((d.stdout or '').strip())
    if d.returncode != 0:
        print('[ERROR] build_dist.mjs failed:\n' + (d.stderr or ''))
        sys.exit(d.returncode)
    build_dir = os.path.join(repo_dir, 'dist')

    # Load from .env if present
    api_token = os.environ.get('CLOUDFLARE_API_TOKEN')
    account_id = os.environ.get('CLOUDFLARE_ACCOUNT_ID')

    if not api_token and os.path.exists(env_file):
        with open(env_file, 'r', encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line.startswith('CLOUDFLARE_API_TOKEN='):
                    api_token = line.split('=', 1)[1].strip().strip('"').strip("'")
                elif line.startswith('CLOUDFLARE_ACCOUNT_ID='):
                    account_id = line.split('=', 1)[1].strip().strip('"').strip("'")

    if not api_token:
        print("[ERROR] CLOUDFLARE_API_TOKEN is not set.")
        print("Please create an API Token at https://dash.cloudflare.com/profile/api-tokens with 'Cloudflare Pages: Edit' permission,")
        print(f"and save it in {env_file} as CLOUDFLARE_API_TOKEN=your_token")
        sys.exit(1)

    env = os.environ.copy()
    if tools_dir:
        env['PATH'] = tools_dir + ';' + env.get('PATH', '')
    env['CLOUDFLARE_API_TOKEN'] = api_token
    if account_id:
        env['CLOUDFLARE_ACCOUNT_ID'] = account_id

    cmd = [
        wrangler_cmd,
        'pages', 'deploy',
        build_dir,
        '--project-name', 'watchvibe',
        '--commit-dirty=true'
    ]

    print(f"[WatchVibe CLI] Deploying {build_dir} to Cloudflare Pages (project: watchvibe)...")
    proc = subprocess.run(cmd, cwd=repo_dir, env=env, text=True, encoding='utf-8', errors='replace', capture_output=True)
    print(proc.stdout)
    if proc.stderr:
        print(proc.stderr, file=sys.stderr)

    if proc.returncode == 0:
        print("\n✨ Deployment completed successfully!")
        print("Live Production URL: https://watchvibe.app/")
    else:
        print(f"\n❌ Deployment exited with code {proc.returncode}")
        sys.exit(proc.returncode)

if __name__ == '__main__':
    deploy()
