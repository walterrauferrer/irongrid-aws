import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwv2Authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as apigwv2Integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as events from 'aws-cdk-lib/aws-events';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNode from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as snsSubs from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { NagSuppressions } from 'cdk-nag';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

export interface IronGridAppStackProps extends cdk.StackProps {
  readonly repositoryName: string;
  readonly imageTag?: string;
}

export class IronGridAppStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: IronGridAppStackProps) {
    super(scope, id, props);

    const imageTag = props.imageTag ?? 'latest';
    const repository = ecr.Repository.fromRepositoryName(
      this,
      'GameServerRepoRef',
      props.repositoryName
    );

    // High-entropy routing verification token stored in Secrets Manager (CloudFront -> Internal ALB -> ECS)
    const originVerifySecret = new secretsmanager.Secret(this, 'OriginVerifySecret', {
      description: 'Shared verification header between CloudFront VPC Origin and Internal ALB/ECS',
      generateSecretString: {
        excludePunctuation: true,
        passwordLength: 32,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const originVerifyValue = originVerifySecret.secretValue.unsafeUnwrap();

    // =========================================================================
    // 1. Data & Eventing Layer (Serverless, On-Demand, Scale-to-Zero)
    // =========================================================================
    const table = new dynamodb.Table(this, 'IronGridTable', {
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    table.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const telemetryBucket = new s3.Bucket(this, 'TelemetryBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [{ expiration: cdk.Duration.days(30) }],
    });

    const eventBus = new events.EventBus(this, 'GameEventBus', {
      eventBusName: 'irongrid-events',
    });

    // =========================================================================
    // 2. Authentication Layer (Amazon Cognito Email Sign-Up / SRP Sign-In)
    // =========================================================================
    const userPool = new cognito.UserPool(this, 'PlayersUserPool', {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
        preferredUsername: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: {
        sms: false,
        otp: true,
      },
      userVerification: {
        emailStyle: cognito.VerificationEmailStyle.CODE,
        emailSubject: 'ProtoBlitz — Código de verificación',
        emailBody: [
          '<div style="background:#0b111d;padding:28px 16px;font-family:Arial,Helvetica,sans-serif;color:#f8fafc;">',
          '<table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#111927;border:1px solid #334155;border-radius:12px;overflow:hidden;">',
          '<tr><td style="background:#162033;padding:22px 24px;border-bottom:2px solid #f59e0b;text-align:center;">',
          '<div style="font-size:24px;font-weight:900;letter-spacing:2px;color:#f8fafc;">PROTO<span style="color:#f59e0b;">BLITZ</span></div>',
          '<div style="font-size:11px;letter-spacing:1.6px;color:#fbbf24;margin-top:4px;font-weight:700;">COMBATE BLINDADO 3D ONLINE</div>',
          '</td></tr>',
          '<tr><td style="padding:26px 24px;">',
          '<p style="margin:0 0 12px;font-size:15px;color:#e2e8f0;">&iexcl;Bienvenido al frente, Comandante!</p>',
          '<p style="margin:0 0 20px;font-size:13px;line-height:1.5;color:#94a3b8;">Ingres&aacute; el siguiente c&oacute;digo de verificaci&oacute;n de 6 d&iacute;gitos en ProtoBlitz para activar tu cuenta y entrar al garaje 3D:</p>',
          '<div style="background:#020617;border:1px solid #f59e0b;border-radius:10px;padding:16px;text-align:center;margin:0 0 20px;">',
          '<div style="font-size:11px;letter-spacing:1.2px;color:#94a3b8;margin-bottom:6px;">C&Oacute;DIGO DE VERIFICACI&Oacute;N</div>',
          '<div style="font-size:32px;font-weight:900;letter-spacing:8px;color:#fbbf24;font-family:Consolas,monospace;">{####}</div>',
          '</div>',
          '<p style="margin:0;font-size:11px;line-height:1.5;color:#64748b;">Si no solicitaste crear una cuenta en ProtoBlitz, pod&eacute;s ignorar este mensaje de forma segura.</p>',
          '</td></tr>',
          '</table>',
          '</div>',
        ].join(''),
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolClient = userPool.addClient('WebClient', {
      generateSecret: false,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
      preventUserExistenceErrors: true,
    });

    // =========================================================================
    // 3. Serverless API Layer (API Gateway HTTP API + Lambda ARM64)
    // =========================================================================
    const apiLogGroup = new logs.LogGroup(this, 'ApiLambdaLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const apiHandler = new lambdaNode.NodejsFunction(this, 'ApiHandler', {
      entry: path.join(REPO_ROOT, 'apps/api/src/httpHandler.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      logGroup: apiLogGroup,
      environment: {
        TABLE_NAME: table.tableName,
        ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'walterrauferrer@gmail.com',
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
      },
    });
    table.grantReadWriteData(apiHandler);

    const matchConsumerLogGroup = new logs.LogGroup(this, 'MatchConsumerLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const matchConsumer = new lambdaNode.NodejsFunction(this, 'MatchConsumer', {
      entry: path.join(REPO_ROOT, 'apps/api/src/matchConsumer.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: cdk.Duration.seconds(15),
      logGroup: matchConsumerLogGroup,
      environment: {
        TABLE_NAME: table.tableName,
        TELEMETRY_BUCKET: telemetryBucket.bucketName,
      },
      bundling: {
        minify: true,
        sourceMap: true,
        target: 'node22',
      },
    });
    table.grantWriteData(matchConsumer);
    telemetryBucket.grantPut(matchConsumer);

    const matchEventsDlq = new sqs.Queue(this, 'MatchEventsDlq', {
      queueName: 'irongrid-match-events-dlq',
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: cdk.Duration.days(14),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new events.Rule(this, 'MatchCompletedRule', {
      eventBus,
      eventPattern: {
        source: ['irongrid.game-server'],
        detailType: ['MatchCompleted'],
      },
      targets: [
        new targets.LambdaFunction(matchConsumer, {
          deadLetterQueue: matchEventsDlq,
          retryAttempts: 3,
          maxEventAge: cdk.Duration.hours(2),
        }),
      ],
    });

    const httpApi = new apigwv2.HttpApi(this, 'IronGridHttpApi', {
      apiName: 'irongrid-http-api',
      createDefaultStage: false,
    });

    const apiAccessLogGroup = new logs.LogGroup(this, 'HttpApiAccessLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const defaultStage = new apigwv2.HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: {
        rateLimit: 50,
        burstLimit: 100,
      },
      accessLogSettings: {
        destination: new apigwv2.LogGroupLogDestination(apiAccessLogGroup),
      },
    });

    const apiIntegration = new apigwv2Integrations.HttpLambdaIntegration('ApiInt', apiHandler);
    const jwtAuthorizer = new apigwv2Authorizers.HttpUserPoolAuthorizer(
      'CognitoAuthorizer',
      userPool,
      { userPoolClients: [userPoolClient] }
    );

    httpApi.addRoutes({
      path: '/api/health',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/leaderboard',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/analytics',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/client-error',
      methods: [apigwv2.HttpMethod.POST],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/recovery-guard',
      methods: [apigwv2.HttpMethod.POST],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/feedback',
      methods: [apigwv2.HttpMethod.POST],
      integration: apiIntegration,
    });
    httpApi.addRoutes({
      path: '/api/feedback',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
      authorizer: jwtAuthorizer,
    });
    httpApi.addRoutes({
      path: '/api/profile',
      methods: [apigwv2.HttpMethod.GET],
      integration: apiIntegration,
      authorizer: jwtAuthorizer,
    });

    // =========================================================================
    // 4. Real-Time Game Server Layer (VPC 0-NAT + Internal ALB + ECS Fargate ARM64)
    // =========================================================================
    const vpcCidr = '10.20.0.0/16';
    const vpc = new ec2.Vpc(this, 'GameVpc', {
      ipAddresses: ec2.IpAddresses.cidr(vpcCidr),
      maxAzs: 2,
      natGateways: 0, // FinOps: saves ~USD 65/mo!
      subnetConfiguration: [
        {
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
        {
          name: 'Isolated',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    const albSg = new ec2.SecurityGroup(this, 'InternalAlbSg', {
      vpc,
      description: 'Internal ALB reachable only via CloudFront VPC Origin',
      allowAllOutbound: false,
    });

    const ecsSg = new ec2.SecurityGroup(this, 'GameServerTaskSg', {
      vpc,
      description: 'ECS Fargate Game Server - zero public inbound traffic',
      allowAllOutbound: true,
    });

    // Allow ONLY Amazon CloudFront origin-facing managed prefix list -> Internal ALB port 80
    // (AWS documented Option 1 for CloudFront VPC Origins; combined with X-Origin-Verify header lock)
    const cloudFrontPrefixList = ec2.PrefixList.fromLookup(this, 'CloudFrontOriginPrefixList', {
      prefixListName: 'com.amazonaws.global.cloudfront.origin-facing',
    });
    albSg.addIngressRule(
      ec2.Peer.prefixList(cloudFrontPrefixList.prefixListId),
      ec2.Port.tcp(80),
      'Allow CloudFront VPC Origin via AWS managed prefix list'
    );
    // Only allow Internal ALB -> ECS task port 8080
    ecsSg.addIngressRule(albSg, ec2.Port.tcp(8080), 'Allow traffic only from Internal ALB');
    albSg.addEgressRule(ecsSg, ec2.Port.tcp(8080), 'Forward to ECS Game Server');

    const internalAlb = new elbv2.ApplicationLoadBalancer(this, 'InternalGameAlb', {
      vpc,
      internetFacing: false, // Zero public IP! Reached privately via CloudFront VPC Origin
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroup: albSg,
      idleTimeout: cdk.Duration.seconds(300),
    });

    const targetGroup = new elbv2.ApplicationTargetGroup(this, 'GameServerTg', {
      vpc,
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      deregistrationDelay: cdk.Duration.seconds(15),
      stickinessCookieDuration: cdk.Duration.hours(12),
      healthCheck: {
        path: '/health',
        interval: cdk.Duration.seconds(15),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
    });

    const listener = internalAlb.addListener('HttpListener', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'application/json',
        messageBody: JSON.stringify({ error: 'Direct access forbidden' }),
      }),
    });

    listener.addAction('ForwardVerifiedCloudFront', {
      priority: 10,
      conditions: [elbv2.ListenerCondition.httpHeader('X-Origin-Verify', [originVerifyValue])],
      action: elbv2.ListenerAction.forward([targetGroup]),
    });

    const cluster = new ecs.Cluster(this, 'GameCluster', {
      vpc,
      clusterName: 'irongrid-cluster',
      containerInsightsV2: ecs.ContainerInsights.ENHANCED,
    });

    const gameLogGroup = new logs.LogGroup(this, 'GameServerLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const taskDef = new ecs.FargateTaskDefinition(this, 'GameServerTaskDef', {
      cpu: 256,
      memoryLimitMiB: 512,
      runtimePlatform: {
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
      },
    });

    taskDef.addContainer('game-server', {
      image: ecs.ContainerImage.fromEcrRepository(repository, imageTag),
      portMappings: [{ containerPort: 8080, protocol: ecs.Protocol.TCP }],
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: 'game-server',
        logGroup: gameLogGroup,
      }),
      environment: {
        PORT: '8080',
        AWS_REGION: this.region,
        TABLE_NAME: table.tableName,
        EVENT_BUS_NAME: eventBus.eventBusName,
        COGNITO_USER_POOL_ID: userPool.userPoolId,
        COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
        ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'walterrauferrer@gmail.com',
        MAX_GUEST_SLOTS: '12',
      },
      secrets: {
        ORIGIN_VERIFY_SECRET: ecs.Secret.fromSecretsManager(originVerifySecret),
      },
    });

    // Least-privilege IAM for Game Server task
    table.grantReadWriteData(taskDef.taskRole);
    eventBus.grantPutEventsTo(taskDef.taskRole);

    const fargateService = new ecs.FargateService(this, 'GameServerService', {
      cluster,
      taskDefinition: taskDef,
      desiredCount: 1,
      assignPublicIp: true, // Required for outbound ECR/AWS API access with 0 NAT Gateways; SG blocks all public ingress
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [ecsSg],
      minHealthyPercent: 50,
      maxHealthyPercent: 200,
      circuitBreaker: { enable: true, rollback: true },
    });

    fargateService.attachToApplicationTargetGroup(targetGroup);

    // Auto Scaling (1 -> 4 ARM64 tasks on demand)
    const scaling = fargateService.autoScaleTaskCount({
      minCapacity: 1,
      maxCapacity: 4,
    });
    scaling.scaleOnCpuUtilization('ScaleOnCpu', {
      targetUtilizationPercent: 65,
      scaleInCooldown: cdk.Duration.seconds(120),
      scaleOutCooldown: cdk.Duration.seconds(30),
    });

    // =========================================================================
    // 5. Frontend & Global Edge Delivery (S3 OAC + CloudFront + VPC Origin)
    // =========================================================================
    const webBucket = new s3.Bucket(this, 'WebClientBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const apiDomain = cdk.Fn.select(2, cdk.Fn.split('/', defaultStage.url));
    const apiOrigin = new origins.HttpOrigin(apiDomain, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
    });

    const vpcOrigin = origins.VpcOrigin.withApplicationLoadBalancer(internalAlb, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      httpPort: 80,
      customHeaders: {
        'X-Origin-Verify': originVerifyValue,
      },
    });

    const distribution = new cloudfront.Distribution(this, 'IronGridCdn', {
      comment: 'IronGrid 3D Online Tank Battle (S3 OAC + HTTP API + VPC Origin WS)',
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
      },
      additionalBehaviors: {
        'config.json': {
          origin: origins.S3BucketOrigin.withOriginAccessControl(webBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        },
        'api/*': {
          origin: apiOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
        'ws*': {
          origin: vpcOrigin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
        },
      },
    });

    // Deploy compiled React/Three.js client + runtime Cognito config.json
    new s3deploy.BucketDeployment(this, 'DeployWebClient', {
      destinationBucket: webBucket,
      distribution,
      distributionPaths: ['/', '/index.html', '/config.json'],
      sources: [
        s3deploy.Source.asset(path.join(REPO_ROOT, 'apps/client/dist')),
        s3deploy.Source.jsonData('config.json', {
          cognitoRegion: this.region,
          userPoolId: userPool.userPoolId,
          userPoolClientId: userPoolClient.userPoolClientId,
        }),
      ],
    });

    // =========================================================================
    // 6. Production Observability: SNS Alerts, CloudWatch Alarms & Dashboard
    // =========================================================================
    const alertsTopic = new sns.Topic(this, 'IronGridAlertsTopic', {
      topicName: 'irongrid-ops-alerts',
      displayName: 'IronGrid AWS Operations Alerts',
      enforceSSL: true,
    });
    // enforceSSL replaces default SNS topic policy; explicitly allow CloudWatch Alarms in this account to publish!
    alertsTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowCloudWatchAlarmsPublish',
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [alertsTopic.topicArn],
        conditions: {
          StringEquals: { 'aws:SourceAccount': this.account },
        },
      })
    );
    alertsTopic.addSubscription(new snsSubs.EmailSubscription('walterrauferrer@gmail.com'));
    const snsAction = new cwActions.SnsAction(alertsTopic);

    const highCpuAlarm = new cloudwatch.Alarm(this, 'GameServerHighCpuAlarm', {
      metric: fargateService.metricCpuUtilization({ period: cdk.Duration.minutes(1) }),
      threshold: 85,
      evaluationPeriods: 3,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'ECS Fargate Game Server CPU > 85% for 3 minutes',
    });
    highCpuAlarm.addAlarmAction(snsAction);

    const unhealthyHostAlarm = new cloudwatch.Alarm(this, 'GameServerUnhealthyHostAlarm', {
      metric: targetGroup.metrics.unhealthyHostCount({ period: cdk.Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'Internal ALB detected >= 1 unhealthy ECS game-server task',
    });
    unhealthyHostAlarm.addAlarmAction(snsAction);

    const alb5xxAlarm = new cloudwatch.Alarm(this, 'InternalAlb5xxAlarm', {
      metric: internalAlb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, {
        period: cdk.Duration.minutes(5),
      }),
      threshold: 5,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'Internal ALB returned >= 5 5XX errors in 5 minutes',
    });
    alb5xxAlarm.addAlarmAction(snsAction);

    const apiErrorsAlarm = new cloudwatch.Alarm(this, 'ApiErrorsAlarm', {
      metric: apiHandler.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 5,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'Serverless API Lambda returned >= 5 errors in 5 minutes',
    });
    apiErrorsAlarm.addAlarmAction(snsAction);

    const consumerErrorsAlarm = new cloudwatch.Alarm(this, 'MatchConsumerErrorsAlarm', {
      metric: matchConsumer.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'MatchConsumer Lambda failed (event routed to SQS DLQ after retries)',
    });
    consumerErrorsAlarm.addAlarmAction(snsAction);

    const dlqDepthAlarm = new cloudwatch.Alarm(this, 'MatchEventsDlqAlarm', {
      metric: matchEventsDlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: 'SQS Dead-Letter Queue received >= 1 undelivered match telemetry event',
    });
    dlqDepthAlarm.addAlarmAction(snsAction);

    const opsDashboard = new cloudwatch.Dashboard(this, 'IronGridOpsDashboard', {
      dashboardName: 'IronGrid-Production-Dashboard',
    });
    opsDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'ECS Fargate ARM64 — CPU & Memory (%)',
        width: 12,
        left: [
          fargateService.metricCpuUtilization({ label: 'CPU %', period: cdk.Duration.minutes(1) }),
          fargateService.metricMemoryUtilization({ label: 'Memory %', period: cdk.Duration.minutes(1) }),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: 'Internal ALB — Requests, Healthy Hosts & 5XX',
        width: 12,
        left: [
          internalAlb.metrics.requestCount({ label: 'Requests', period: cdk.Duration.minutes(1) }),
          internalAlb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, {
            label: 'ALB 5XX',
            period: cdk.Duration.minutes(1),
          }),
        ],
        right: [
          targetGroup.metrics.healthyHostCount({ label: 'Healthy Tasks', period: cdk.Duration.minutes(1) }),
          targetGroup.metrics.unhealthyHostCount({ label: 'Unhealthy Tasks', period: cdk.Duration.minutes(1) }),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: 'Serverless Lambdas (API & MatchConsumer)',
        width: 12,
        left: [
          apiHandler.metricInvocations({ label: 'API Invocations', period: cdk.Duration.minutes(5) }),
          matchConsumer.metricInvocations({ label: 'MatchConsumer Invocations', period: cdk.Duration.minutes(5) }),
        ],
        right: [
          apiHandler.metricErrors({ label: 'API Errors', period: cdk.Duration.minutes(5) }),
          matchConsumer.metricErrors({ label: 'Consumer Errors', period: cdk.Duration.minutes(5) }),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: 'DynamoDB On-Demand & Event DLQ',
        width: 12,
        left: [
          table.metricConsumedReadCapacityUnits({ label: 'DDB Read Units', period: cdk.Duration.minutes(5) }),
          table.metricConsumedWriteCapacityUnits({ label: 'DDB Write Units', period: cdk.Duration.minutes(5) }),
        ],
        right: [
          matchEventsDlq.metricApproximateNumberOfMessagesVisible({
            label: 'DLQ Messages',
            period: cdk.Duration.minutes(5),
          }),
        ],
      })
    );

    // =========================================================================
    // 7. Documented cdk-nag Suppressions (Transparent FinOps / Hackathon Trade-offs)
    // =========================================================================
    NagSuppressions.addStackSuppressions(this, [
      {
        id: 'AwsSolutions-DDB3',
        reason: 'Point-in-time recovery disabled during 72-hour hackathon Free Plan to minimize cost; enabled in production.',
      },
      {
        id: 'AwsSolutions-S1',
        reason: 'S3 server access logging omitted for hackathon buckets to keep FinOps minimal; CloudFront/API/ECS logs cover observability.',
      },
      {
        id: 'AwsSolutions-VPC7',
        reason: 'VPC Flow Logs omitted during hackathon to avoid unnecessary CloudWatch Logs ingestion cost.',
      },
      {
        id: 'AwsSolutions-ELB2',
        reason: 'ALB access logging omitted to keep FinOps minimal; ECS structured logs and CloudWatch metrics provide request visibility.',
      },
      {
        id: 'AwsSolutions-CFR1',
        reason: 'Global audience across LatAm/Spain for Código Facilito hackathon; geo-restriction intentionally disabled.',
      },
      {
        id: 'AwsSolutions-CFR2',
        reason: 'WAF WebACL on CloudFront omitted in base stack to keep cost under USD 7/week; API throttling and X-Origin-Verify protect origins.',
      },
      {
        id: 'AwsSolutions-CFR3',
        reason: 'CloudFront standard access logging omitted to avoid extra S3 log bucket overhead during hackathon.',
      },
      {
        id: 'AwsSolutions-CFR4',
        reason: 'Using default CloudFront *.cloudfront.net TLS certificate (no custom domain purchased); TLS 1.2 enforced where applicable.',
      },
      {
        id: 'AwsSolutions-COG2',
        reason: 'Optional MFA omitted for hackathon player onboarding friction; email verification + strong password policy enforced.',
      },
      {
        id: 'AwsSolutions-COG3',
        reason: 'Cognito Advanced Security / Threat Protection incurs paid per-MAU fees outside Free Plan.',
      },
      {
        id: 'AwsSolutions-COG8',
        reason: 'Cognito Plus tier incurs additional per-MAU fees outside Free Plan; Essentials tier with email verification and strict password policy used.',
      },
      {
        id: 'AwsSolutions-SMG4',
        reason: 'Origin verification header is synchronized between CloudFront custom headers and ECS via CDK deploy rather than automatic Secrets Manager Lambda rotation.',
      },
      {
        id: 'AwsSolutions-APIG4',
        reason: 'GET /api/health, /api/leaderboard, /api/analytics and rate-limited POST /api/client-error, /api/recovery-guard, /api/feedback are intentionally public endpoints; /api/profile and GET /api/feedback require Cognito JWT.',
      },
      {
        id: 'AwsSolutions-ECS2',
        reason: 'Non-sensitive configuration passed as container environment variables; X-Origin-Verify is an internal routing token scoped to the private VPC origin.',
      },
      {
        id: 'AwsSolutions-IAM4',
        reason: 'AWSLambdaBasicExecutionRole and AmazonECSTaskExecutionRolePolicy are standard AWS managed policies for Lambda/ECS execution.',
      },
      {
        id: 'AwsSolutions-IAM5',
        reason: 'CDK BucketDeployment and DynamoDB GSI grants require scoped resource wildcards on bucket keys and table indexes.',
      },
      {
        id: 'AwsSolutions-SNS2',
        reason: 'KMS CMK encryption on operational alert SNS topic omitted during hackathon to avoid USD 1/mo KMS key cost; SSL in-transit enforced.',
      },
      {
        id: 'AwsSolutions-SQS3',
        reason: 'MatchEventsDlq is itself the Dead-Letter Queue for failed EventBridge match telemetry deliveries.',
      },
      {
        id: 'AwsSolutions-L1',
        reason: 'CDK BucketDeployment custom resource Lambda runtime is managed internally by aws-cdk-lib.',
      },
    ]);

    // =========================================================================
    // 8. Outputs
    // =========================================================================
    new cdk.CfnOutput(this, 'GameUrl', {
      value: `https://${distribution.distributionDomainName}`,
      description: 'Public HTTPS URL for IronGrid 3D Online Tank Battle',
    });
    new cdk.CfnOutput(this, 'ApiEndpoint', { value: defaultStage.url });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new cdk.CfnOutput(this, 'AlertsTopicArn', { value: alertsTopic.topicArn });
    new cdk.CfnOutput(this, 'DashboardName', { value: opsDashboard.dashboardName });
  }
}
