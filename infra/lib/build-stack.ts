import * as cdk from 'aws-cdk-lib';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { NagSuppressions } from 'cdk-nag';

export class IronGridBuildStack extends cdk.Stack {
  public readonly repository: ecr.Repository;
  public readonly sourceBucket: s3.Bucket;
  public readonly buildProject: codebuild.Project;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    this.repository = new ecr.Repository(this, 'GameServerRepo', {
      repositoryName: 'irongrid-game-server',
      imageScanOnPush: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: true,
      lifecycleRules: [{ maxImageCount: 3, description: 'Keep last 3 images to minimize storage cost' }],
    });

    this.sourceBucket = new s3.Bucket(this, 'BuildSourceBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      lifecycleRules: [{ expiration: cdk.Duration.days(7) }],
    });

    const buildLogGroup = new logs.LogGroup(this, 'BuildLogGroup', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.buildProject = new codebuild.Project(this, 'GameServerArm64Build', {
      projectName: 'irongrid-game-server-arm64',
      description: 'Builds ARM64 Graviton Docker image for IronGrid game server and pushes to ECR',
      source: codebuild.Source.s3({
        bucket: this.sourceBucket,
        path: 'source.zip',
      }),
      environment: {
        buildImage: codebuild.LinuxArmBuildImage.AMAZON_LINUX_2023_STANDARD_3_0,
        computeType: codebuild.ComputeType.SMALL,
        privileged: true,
      },
      environmentVariables: {
        AWS_ACCOUNT_ID: { value: this.account },
        AWS_DEFAULT_REGION: { value: this.region },
        ECR_REPO_URI: { value: this.repository.repositoryUri },
        IMAGE_TAG: { value: 'latest' },
      },
      logging: {
        cloudWatch: { logGroup: buildLogGroup },
      },
      buildSpec: codebuild.BuildSpec.fromObject({
        version: '0.2',
        phases: {
          pre_build: {
            commands: [
              'echo Logging into Amazon ECR...',
              'aws ecr get-login-password --region $AWS_DEFAULT_REGION | docker login --username AWS --password-stdin $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com',
            ],
          },
          build: {
            commands: [
              'echo Building ARM64 game-server Docker image...',
              'docker build -f apps/game-server/Dockerfile -t $ECR_REPO_URI:$IMAGE_TAG .',
            ],
          },
          post_build: {
            commands: [
              'echo Pushing image to ECR...',
              'docker push $ECR_REPO_URI:$IMAGE_TAG',
            ],
          },
        },
      }),
    });

    this.repository.grantPullPush(this.buildProject);
    this.sourceBucket.grantRead(this.buildProject);

    NagSuppressions.addResourceSuppressions(
      this.sourceBucket,
      [
        {
          id: 'AwsSolutions-S1',
          reason: 'Ephemeral 7-day build artifact bucket for hackathon CI; S3 server access logs omitted to keep FinOps minimal.',
        },
      ],
      true
    );

    NagSuppressions.addResourceSuppressions(
      this.buildProject,
      [
        {
          id: 'AwsSolutions-CB3',
          reason: 'Privileged mode is required by AWS CodeBuild to run Docker builds for ECS Fargate container images.',
        },
        {
          id: 'AwsSolutions-CB4',
          reason: 'Uses AWS-managed S3 encryption to avoid monthly KMS CMK fee during Free Plan hackathon.',
        },
        {
          id: 'AwsSolutions-IAM5',
          reason: 'CDK grantPullPush/grantRead generates scoped resource wildcards for CodeBuild logs, ECR auth token, and S3 object keys.',
        },
      ],
      true
    );

    new cdk.CfnOutput(this, 'EcrRepoUri', { value: this.repository.repositoryUri });
    new cdk.CfnOutput(this, 'BuildSourceBucketName', { value: this.sourceBucket.bucketName });
    new cdk.CfnOutput(this, 'CodeBuildProjectName', { value: this.buildProject.projectName });
  }
}
