# IronGrid AWS — Batalla 3D de Tanques Multijugador Online

Proyecto desarrollado para el **Hackathon AWS desde Cero** (Código Facilito × AWS) — **RETO 4: Videojuegos**.

## Arquitectura (Híbrida: Contenedores ARM64 + Serverless)
- **Entrega Global:** Amazon CloudFront + Amazon S3 privado (OAC)
- **Servidor de Partidas en Tiempo Real (20 Hz):** Amazon ECS Fargate (ARM64 Graviton) detrás de un ALB interno conectado vía **CloudFront VPC Origin** (sin IP pública y sin NAT Gateways)
- **Build de Contenedores en la Nube:** AWS CodeBuild (ARM64) → Amazon ECR
- **Autenticación y Meta-juego Serverless:** Amazon Cognito + API Gateway HTTP API + AWS Lambda (ARM64) + Amazon DynamoDB (On-Demand) + Amazon EventBridge
- **Infraestructura como Código:** AWS CDK (TypeScript) validado con `cdk-nag`

*(En construcción activa — Fase Walking Skeleton 1v1 → despliegue end-to-end → escalado a 7v7 y pulido visual).*
