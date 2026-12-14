<p align="center">
  <img src="apps/client/public/protoblitz-hero.jpg" alt="ProtoBlitz — 3D Online Tank Battle on AWS" width="540" />
</p>

<h1 align="center">ProtoBlitz — Combate Blindado 3D Multijugador Online en AWS</h1>

<p align="center">
  <strong>Hackathon AWS desde Cero (Código Facilito × AWS) · RETO 4: Videojuegos</strong><br/>
  Juego 3D multijugador en tiempo real (PC + Móvil) con física autoritativa de blindaje y arquitectura híbrida <strong>ECS Fargate ARM64 + Serverless</strong> en <code>us-east-2</code>.
</p>

<p align="center">
  <a href="https://d1ciq1cu300h9t.cloudfront.net"><strong>Jugar Demo en Vivo (HTTPS / WSS)</strong></a>
</p>

---

## 1. Problema y Propuesta de Valor

Desplegar un videojuego 3D multijugador en tiempo real en la nube suele chocar con tres barreras reales:
1. **Costo fijo elevado:** servidores EC2 siempre encendidos + NAT Gateways (~USD 65–120/mes) + bases relacionales sobredimensionadas.
2. **Latencia y descargas pesadas:** modelos `.glb` y texturas externas de 30–100 MB que arruinan la experiencia en navegador/móvil y disparan el *egress* de CDN.
3. **Seguridad y resiliencia descuidadas en prototipos:** IPs públicas expuestas, sin autenticación fuerte, sin protección anti-spam/DoS ni alertas operacionales.

**ProtoBlitz** resuelve los tres frentes combinando:
- **Motor 3D procedural WebGL (Three.js + PBR + Web Audio API):** **0 KB** de modelos 3D o audios externos (~301 KB gzip totales), renderizado optimizado con *batching* estático (~8.600 → ~200 *draw calls*/frame) y **Client-Side Prediction a 60 FPS** para jugar fluido desde Latinoamérica con 160–200 ms de RTT hacia `us-east-2`.
- **Arquitectura híbrida Well-Architected en AWS:** lo que exige estado continuo a 20 Hz corre en **ECS Fargate ARM64 (Graviton)** con Auto Scaling (1 → 4 tareas), mientras autenticación, APIs, ranking y analítica escalan a cero en **Cognito, API Gateway, Lambda ARM64, EventBridge, SQS DLQ, DynamoDB On-Demand y S3**.
- **Blindaje perimetral real:** orígenes privados sin IP de entrada pública (**S3 OAC** + **CloudFront VPC Origin** hacia **ALB interno** con *Managed Prefix List* de CloudFront + token `X-Origin-Verify` en **Secrets Manager**), **0 NAT Gateways**, **2FA TOTP opcional en Cognito** y auditoría automática **`cdk-nag`**.

---

## 2. Arquitectura AWS (`us-east-2`)

```mermaid
flowchart LR
    Player["Jugador Web / Móvil (Three.js 3D + Touch)"] -->|HTTPS / WSS| CF["Amazon CloudFront (CDN Global + TLS)"]

    CF -->|OAC Privado| S3Web["Amazon S3 (Cliente Estático + Logos)"]
    CF -->|/api/*| APIGW["API Gateway HTTP API (Throttling 50 rps)"]
    CF -->|/ws + X-Origin-Verify| VpcOrigin["CloudFront VPC Origin"]

    Player -->|SRP / JWT / 2FA TOTP| Cognito["Amazon Cognito User Pool (Email HTML + MFA)"]

    APIGW --> ApiLambda["AWS Lambda ARM64 (Leaderboard, Profile, Analytics, Feedback, Client Errors, Recovery Guard)"]
    ApiLambda <--> DDB["Amazon DynamoDB (Single-Table On-Demand + GSI1)"]

    VpcOrigin -->|Managed Prefix List + X-Origin-Verify| ALB["Internal ALB (Sticky WS + /ws/health)"]
    ALB --> ECS["ECS Fargate ARM64 Graviton (1→4 tareas, Circuit Breaker, 0 NAT GW)"]
    ECS -.->|JWT Verify| Cognito
    ECS <-->|LiveOps Balance Config| DDB
    ECS -->|MatchCompleted| EB["Amazon EventBridge"]

    EB -->|Retry + DLQ| MatchLambda["AWS Lambda ARM64 (MatchConsumer)"]
    EB -.->|Fallos| DLQ["Amazon SQS (Dead-Letter Queue)"]
    MatchLambda --> DDB
    MatchLambda --> S3Tel["Amazon S3 Telemetría (Lifecycle 30d)"]

    ECS --> CW["CloudWatch Logs, Dashboard & 6 Alarmas"]
    ApiLambda --> CW
    DLQ --> CW
    CW -->|Alertas Real-Time| SNS["Amazon SNS (Email Ops)"]

    CodeBuild["AWS CodeBuild ARM64"] -->|Build nativo Linux ARM64| ECR["Amazon ECR (Scan + Lifecycle 5 imgs)"]
    ECR -.-> ECS
```

### Por qué cada servicio de AWS

| Capa | Servicio AWS | Rol y Decisión de Ingeniería (FinOps + Seguridad) |
|---|---|---|
| **Edge & CDN** | **Amazon CloudFront + S3 (OAC)** | Punto único HTTPS/WSS global. S3 100% privado (`BLOCK_ALL`) accesible solo por CloudFront OAC. |
| **Entrada Privada WS** | **CloudFront VPC Origin + Internal ALB + Secrets Manager** | Conecta WebSockets al ALB interno sin exponer IP pública del backend. Security Group restringido al *Managed Prefix List* de CloudFront + verificación criptográfica de header `X-Origin-Verify`. |
| **Identidad & 2FA** | **Amazon Cognito User Pool** | Registro con correo HTML personalizado, login SRP, *"Olvidé mi contraseña"*, re-autenticación en cambios sensibles y **2FA TOTP opcional** (sin SMS → costo **USD 0.00**). |
| **Cómputo Tiempo Real** | **ECS Fargate ARM64 (Graviton)** | Loop autoritativo de física a 20 Hz (`0.25 vCPU / 0.5 GB`). Graviton reduce costo ~20% vs x86; Auto Scaling `1 → 4`, *Deployment Circuit Breaker* con rollback automático y **0 NAT Gateways** (ahorra ~USD 65/mes). |
| **API Serverless** | **API Gateway HTTP API + Lambda ARM64** | Endpoints `/api/leaderboard`, `/api/analytics`, `/api/client-error`, `/api/profile` (JWT), `/api/recovery-guard` (máx. 1 recuperación/24h/correo) y `/api/feedback` (`POST` para reportes de jugadores, `GET` protegido por JWT + Admin). Escalan a cero. |
| **Datos & LiveOps** | **Amazon DynamoDB (Single-Table + GSI1)** | Modo `PAY_PER_REQUEST` (escala a cero). Almacena perfiles, ranking multi-filtro por modo y clase (`LB#<modo>#<clase>` sin `Scan`), configuración de balanceo y reglas de partida en vivo (`CONFIG#GAME`), buzón de bugs/sugerencias (`FEEDBACK#ALL`) y guardián de recuperación 24h. |
| **Eventos Desacoplados** | **EventBridge + SQS DLQ + Lambda + S3** | El cierre de partida nunca bloquea el tick de juego: `MatchCompleted` se procesa asíncronamente en Lambda, persiste en DynamoDB + archiva JSON en S3 (expiración 30 días) y protege fallos con SQS DLQ. |
| **CI/CD Contenedores** | **AWS CodeBuild ARM64 + Amazon ECR** | Compilación nativa `linux/arm64` en la nube sin Docker local, con escaneo de imágenes y política de retención de 5 versiones. |
| **Observabilidad** | **CloudWatch Dashboard + 6 Alarmas + SNS** | Logs estructurados en JSON (servidor + errores del navegador), dashboard operacional y 6 alarmas (CPU ECS, tareas caídas, ALB 5XX, errores Lambda API/Consumer y mensajes en DLQ) enviando alertas reales por correo vía SNS. |
| **IaC & Compliance** | **AWS CDK (TypeScript) + `cdk-nag`** | Dos stacks desacoplados (`IronGridBuildStack` y `IronGridAppStack`) auditados con `AwsSolutionsChecks` (`cdk synth --strict`). |

---

## 3. Características del Producto (ProtoBlitz)

- **Combate Blindado 3D Autoritativo:**
  - **2 Bandos (Eje vs Aliados)** y **4 Clases asimétricas** (8 vehículos únicos: *Kugelblitz / Gyro-Strike*, *Panzer-Wurf / T64-Calliope*, *Koloss / Leviathan*, *Viper / Molot*).
  - **Física táctica real:** espesores de blindaje frontal/lateral/trasero, rebotes por ángulo (*ricochet*), penetración con caída por distancia, daño aleatorio ±15% (`Math.ceil`), colisiones sólidas orientadas por masa, retroceso del cañón, **HP independiente en 4 módulos** (Orugas, Motor, Cañón, Torreta), kit de reparación `[R]`, salva de cohetes `[F]` en Medianos y escudo anti-spawn-camp de 2s.
- **6 Mapas con Biomas 3D y Desniveles Reales:**
  - *Eliminación:* **Fortaleza Central** (Industrial), **Cresta de Hierro** (Desierto rocoso), **Pueblo Hundido** (Aldea otoñal).
  - *Captura de Banderas (A/B/C):* **Valle de Banderas** (Pradera europea), **Colina 73** (Frente invernal nevado), **Paso del Río** (Cruce fluvial con agua 3D).
- **Modos Flexibles y Comunidad:**
  - Tamaños **`1v1`, `2v2`, `5v5` y `7v7`** · 3 Duraciones configurables: **`BLITZ` (Rápido · 1x)**, **`BATALLA` (Normal · 2x)** y **`GUERRA` (Largo · 4x)**.
  - **`Batalla Rápida`** separada del creador de sala (empareja al bando con menos humanos o crea partida aleatoria con bots) y **Sala de Espera previa** (sin auto-equilibrio + links directos `?room=...`).
  - **Modo Invitado (Demo)** con tope de `12` cupos simultáneos + **Cola de Espera FIFO en vivo**.
  - **Chat en Lobby y Partida** con anti-spam server-side, **Tabla en vivo (`TAB`)**, **Kill Feed**, **arco direccional de daño**, **dirección intuitiva en reversa**, **Menú de Opciones en partida** y **soporte multi-touch móvil** con pantalla completa horizontal.
- **LiveOps, Feedback & Perfil de Usuario:**
  - **Panel Admin (`Balance Admin`)** para editar estadísticas de los 4 tanques, salva de cohetes y **Puntos y Modos** (duración base y metas por tamaño de equipo) en vivo en DynamoDB.
  - **Herramienta de Bugs y Sugerencias** accesible desde el menú (`POST /api/feedback`) con **Buzón Admin** integrado dentro de **Telemetría AWS** (`GET /api/feedback` protegido por JWT + `ADMIN_EMAILS`).
  - **Mi Perfil integrado:** estadísticas personales desacopladas de los filtros del ranking (`/api/profile`), cambio de nombre/correo/contraseña con re-autenticación obligatoria, **2FA TOTP**, renovación automática de JWT al reconectar y customización de retícula y sensibilidad.

---

## 4. Métricas Reales, Resiliencia y FinOps

### Telemetría real medida en producción (`us-east-2`)
- **Partidas completadas en pruebas reales:** `94+` partidas · `1.201+` bajas · `615.385+` daño acumulado · `21.135+` rebotes/bloqueos · `479+` banderas capturadas.
- **Costo real medido en AWS:** **menos de USD 2** acumulados durante todo el desarrollo, pruebas con amigos y despliegues (~**USD 0.0325/hora** / ~USD 0.78/día por el servidor 24/7 en Fargate ARM64 + ALB interno; la capa Serverless escala a cero en Free Tier).
- **Control presupuestario:** Presupuesto y alertas configurados en **AWS Settings / AWS Budgets**.

### Pruebas de Caos (*Chaos Testing*) y Hallazgo Real Corregido
Antes de la entrega ejecutamos pruebas controladas de fallos en producción:
1. **Alarma SNS real (hallazgo real de seguridad):** al activar `enforceSSL: true` en `sns.Topic`, CDK reemplazó la *resource policy* por defecto y bloqueó silenciosamente a `cloudwatch.amazonaws.com`. La prueba controlada detectó el fallo en CloudWatch History, agregamos el permiso explícito acotado por `aws:SourceAccount` y verificamos la llegada del correo real de alerta.
2. **Tolerancia a fallos en el navegador:** `ErrorBoundary` React + recuperación de pérdida de contexto WebGL + pantallas dedicadas para caída de red, sesión duplicada (`4001`), *rate-limit* (`4008`) y expiración JWT, reportando incidentes a CloudWatch Logs mediante `POST /api/client-error`.
3. **Protección anti-abuso:** límite de `150` sockets/nodo, `20` salas/nodo, cooldown de `8s` por sala, máx. `1` sesión por usuario Cognito, *rate limit* de `45` msg/s, chat anti-spam, tope de `12` invitados con cola FIFO y máx. `1` recuperación de contraseña por día por correo.

---

## 5. Estructura del Monorepo

```text
protoblitz-aws/
├── packages/shared/       # Física 3D de terreno, blindaje, colisiones orientadas, mapas y protocolo WS
├── apps/game-server/      # Servidor Node.js/TypeScript autoritativo 20 Hz (Docker ARM64 -> ECS Fargate)
├── apps/api/              # Lambdas ARM64: HTTP API (leaderboard/profile/analytics/feedback/errors/recovery-guard) + MatchConsumer
├── apps/client/           # Cliente WebGL 3D (React + Vite + Three.js + PBR + Web Audio + Touch)
├── infra/                 # AWS CDK (IronGridBuildStack + IronGridAppStack + cdk-nag)
└── scripts/               # Automatización de build ARM64 en AWS CodeBuild
```

---

## 6. Despliegue Reproducible (`AWS CDK`) y Limpieza

### Requisitos previos
- Node.js 20+, AWS CLI autenticado en tu región seleccionada (`us-east-2`) y `cdk bootstrap` ejecutado una vez.

### Desplegar desde cero (sin Docker local)
```bash
# 1. Instalar dependencias y compilar todos los workspaces
npm install
npm run build

# 2. Validar seguridad e IaC con cdk-nag
cd infra && npx cdk synth --strict && cd ..

# 3. Desplegar stack de CI/CD (ECR + CodeBuild ARM64)
cd infra && npx cdk deploy IronGridBuildStack --exclusively --require-approval never && cd ..

# 4. Compilar imagen Docker ARM64 en la nube hacia ECR
./scripts/build-image-cloud.ps1 -Region us-east-2

# 5. Desplegar infraestructura completa de producción (VPC, ECS, CloudFront, Cognito, API, DynamoDB, Alertas)
cd infra && npx cdk deploy IronGridAppStack --exclusively --require-approval never && cd ..
```

### Desarrollo local (sin costos AWS)
```bash
npm run build
node apps/game-server/dist/index.js          # Terminal 1 (:8080)
npm run dev --workspace=@irongrid/client     # Terminal 2 (:5173)
```

### Limpieza completa de recursos (evitar cargos al finalizar)
```bash
cd infra
npx cdk destroy IronGridAppStack --force
npx cdk destroy IronGridBuildStack --force
```
