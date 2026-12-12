import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicHtmlDir = path.join(rootDir, 'public_html');

if (!fs.existsSync(distDir)) {
  console.error('dist/ directory not found. Run `npm run build` first.');
  process.exit(1);
}

fs.rmSync(publicHtmlDir, { recursive: true, force: true });
fs.cpSync(distDir, publicHtmlDir, { recursive: true });

const htaccessContent = `# SWI AFRICA BANK SAB (UDF) — Hostinger public_html Configuration
Options -Indexes

<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteBase /

  # Enforce HTTPS when running on Hostinger SSL
  RewriteCond %{HTTPS} !=on
  RewriteCond %{HTTP:X-Forwarded-Proto} !https
  RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]

  # Single-Page Application Fallback (serve existing files directly)
  RewriteCond %{REQUEST_FILENAME} -f [OR]
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteRule ^ - [L]
  RewriteRule ^ index.html [L]
</IfModule>

<IfModule mod_headers.c>
  Header always set X-Content-Type-Options "nosniff"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  Header always set Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()"
  Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
</IfModule>

<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/plain text/css application/javascript application/json image/svg+xml
</IfModule>
`;

fs.writeFileSync(path.join(publicHtmlDir, '.htaccess'), htaccessContent, 'utf8');

const robotsContent = `User-agent: *
Allow: /
`;
fs.writeFileSync(path.join(publicHtmlDir, 'robots.txt'), robotsContent, 'utf8');

const deployGuide = `SWI AFRICA BANK SAB (UDF) — Hostinger public_html Deployment Instructions
=====================================================================

1. Upload every file inside this public_html/ folder (including the hidden .htaccess file)
   into your Hostinger domain's public_html/ directory via Hostinger File Manager or SFTP.
2. Ensure SSL is active in Hostinger hPanel (the included .htaccess enforces HTTPS and
   configures SPA routing and browser security headers).
3. To regenerate this folder after edits, run:
     npm run build:hostinger
4. Note: All sample names and ledger balances in this web application are illustrative
   sandbox figures only. For full server-side scrypt authentication and Gemini treasury
   intelligence, host the Node server (npm run start) with GEMINI_API_KEY and
   AFRICA_BANK_BOARD_PASSCODE configured.
`;

fs.writeFileSync(path.join(publicHtmlDir, 'HOSTINGER_DEPLOY.txt'), deployGuide, 'utf8');

console.log(`Built Hostinger static package at ${publicHtmlDir}`);
