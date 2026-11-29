import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { assetVaiNoPacote } from './assets-do-pacote.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WEB_ROOT = path.resolve(__dirname, '../../');
const EB_DIR = path.join(WEB_ROOT, 'eb-package');
const ZIP_OUTPUT = path.join(WEB_ROOT, 'deploy-api-aws.zip');

async function bundle() {
  console.log('--- PREPARANDO PACOTE DE IMPLANTAÇÃO PARA ELASTIC BEANSTALK ---');
  
  if (fs.existsSync(EB_DIR)) {
    fs.rmSync(EB_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(EB_DIR, { recursive: true });

  // 1. Copia main.js
  console.log('1. Copiando main.js...');
  fs.copyFileSync(
    path.join(WEB_ROOT, 'apps/api/dist/main.js'),
    path.join(EB_DIR, 'main.js')
  );

  // 2. Copia assets se existirem — sem .json/credenciais (a pasta é pública e,
  // na máquina do dev, carrega a chave do Firebase).
  const assetsSrc = path.join(WEB_ROOT, 'apps/api/dist/assets');
  if (fs.existsSync(assetsSrc)) {
    console.log('2. Copiando assets (sem .json/credenciais)...');
    fs.cpSync(assetsSrc, path.join(EB_DIR, 'assets'), {
      recursive: true,
      filter: (origem) => assetVaiNoPacote(path.relative(assetsSrc, origem)),
    });
  }

  // 3. Copia Prisma Client gerado (mantendo a mesma estrutura relativa)
  console.log('3. Copiando Prisma generated client...');
  const prismaDest = path.join(EB_DIR, 'apps/api/src/app/prisma/generated');
  fs.mkdirSync(prismaDest, { recursive: true });
  fs.cpSync(
    path.join(WEB_ROOT, 'apps/api/src/app/prisma/generated'),
    prismaDest,
    { recursive: true }
  );

  // 4. Copia prisma/schema.prisma
  const prismaSchemaDest = path.join(EB_DIR, 'prisma');
  fs.mkdirSync(prismaSchemaDest, { recursive: true });
  fs.copyFileSync(
    path.join(WEB_ROOT, 'prisma/schema.prisma'),
    path.join(prismaSchemaDest, 'schema.prisma')
  );

  // 5. Cria package.json de produção com todas as dependências do backend
  console.log('4. Criando package.json de produção...');
  const pkg = {
    name: 'click-prestare-api',
    version: '1.0.0',
    private: true,
    scripts: {
      start: 'node main.js --xray'
    },
    dependencies: {
      "@anthropic-ai/bedrock-sdk": "1.1.0",
      "@anthropic-ai/sdk": "1.3.0",
      "@aws-sdk/client-bedrock-runtime": "^3.1161.0",
      "@aws-sdk/client-marketplace-metering": "^3.1161.0",
      "@aws-sdk/client-rekognition": "^3.1161.0",
      "@aws-sdk/client-s3": "^3.1048.0",
      "@aws-sdk/client-ssm": "^3.1161.0",
      "@aws-sdk/credential-providers": "^3.1161.0",
      "@aws-sdk/s3-request-presigner": "^3.1048.0",
      "@nestjs/common": "^11.0.0",
      "@nestjs/core": "^11.0.0",
      "@nestjs/jwt": "^11.0.2",
      "@nestjs/passport": "^11.0.5",
      "@nestjs/platform-express": "^11.0.0",
      "@nestjs/platform-socket.io": "^11.1.28",
      "@nestjs/throttler": "^6.5.0",
      "@nestjs/websockets": "^11.1.28",
      "@prisma/client": "^6.19.3",
      "@socket.io/redis-adapter": "^8.3.0",
      "adm-zip": "^0.6.1",
      "aws-xray-sdk-core": "3.12.0",
      "aws-xray-sdk-express": "3.12.0",
      "axios": "^1.6.0",
      "bcrypt": "^6.0.0",
      "class-transformer": "^0.5.1",
      "class-validator": "^0.15.1",
      "firebase-admin": "^13.9.0",
      "helmet": "^8.1.0",
      "node-forge": "^1.4.0",
      "nodemailer": "^8.0.7",
      "passport": "^0.7.0",
      "passport-jwt": "^4.0.1",
      "pdf-parse": "^2.4.5",
      "pdfmake": "^0.3.8",
      "redis": "^6.4.0",
      "reflect-metadata": "^0.1.13",
      "resend": "^6.12.3",
      "rxjs": "^7.8.0",
      "sharp": "0.34.5",
      "socket.io": "^4.8.3",
      "socket.io-client": "^4.8.3",
      "tslib": "^2.3.0",
      "xlsx": "^0.18.5"
    },
    engines: {
      node: "24.x"
    }
  };
  fs.writeFileSync(path.join(EB_DIR, 'package.json'), JSON.stringify(pkg, null, 2));

  // 6. Cria Procfile
  // `--xray` liga o AWS X-Ray (ver apps/api/src/app/common/xray.ts): o EB não
  // define NODE_ENV e o env não comporta variável nova (limite de 4096).
  console.log('5. Criando Procfile...');
  fs.writeFileSync(path.join(EB_DIR, 'Procfile'), 'web: node main.js --xray\n');

  // 6.1 Cria .env só com configuração não secreta de SMTP. Usuário, senha e
  // remetente ficam nas variáveis de ambiente do Elastic Beanstalk.
  console.log('5.1 Criando .env com configuração de SMTP (sem credenciais)...');
  const fallbackEnv = `# SMTP do Google Workspace (credenciais nas variáveis do Elastic Beanstalk)
SMTP_SERVICE="gmail"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT=587
SMTP_SECURE=false
`;
  fs.writeFileSync(path.join(EB_DIR, '.env'), fallbackEnv, 'utf8');

  // 6.2 Copia .platform/ (hooks e config de nginx do Elastic Beanstalk).
  // Sem isto, qualquer arquivo em .platform/ (ex.: client_max_body_size)
  // nunca chega no zip publicado — fica no repo mas o EB nunca vê.
  const platformSrc = path.join(WEB_ROOT, '.platform');
  if (fs.existsSync(platformSrc)) {
    console.log('5.2 Copiando .platform/ (config de nginx do EB)...');
    fs.cpSync(platformSrc, path.join(EB_DIR, '.platform'), { recursive: true });
  }

  // 6.3 Copia .ebextensions/ (option_settings do EB, ex.: daemon do X-Ray).
  // Config de ambiente vai por aqui, não por variável: o env do EB está no
  // limite de 4096 caracteres.
  const ebextSrc = path.join(WEB_ROOT, '.ebextensions');
  if (fs.existsSync(ebextSrc)) {
    console.log('5.3 Copiando .ebextensions/ (config do ambiente EB)...');
    fs.cpSync(ebextSrc, path.join(EB_DIR, '.ebextensions'), { recursive: true });
  }

  // 7. Gera o arquivo .zip compatível com Linux usando adm-zip
  if (fs.existsSync(ZIP_OUTPUT)) {
    fs.unlinkSync(ZIP_OUTPUT);
  }
  console.log('6. Gerando arquivo zip compatível com Linux (POSIX /)...');
  const AdmZip = (await import('adm-zip')).default;
  const zip = new AdmZip();
  zip.addLocalFolder(EB_DIR);
  zip.writeZip(ZIP_OUTPUT);

  const stats = fs.statSync(ZIP_OUTPUT);
  console.log(`\n🎉 Pacote de deploy gerado com sucesso:`);
  console.log(`- Arquivo: ${ZIP_OUTPUT}`);
  console.log(`- Tamanho: ${(stats.size / (1024 * 1024)).toFixed(2)} MB`);
}

bundle().catch(console.error);
