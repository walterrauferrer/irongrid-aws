#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';
import { IronGridBuildStack } from '../lib/build-stack.js';
import { IronGridAppStack } from '../lib/app-stack.js';

const app = new cdk.App();

const env: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT || '539912915556',
  region: process.env.CDK_DEFAULT_REGION || 'us-east-2',
};

const buildStack = new IronGridBuildStack(app, 'IronGridBuildStack', { env });

const appStack = new IronGridAppStack(app, 'IronGridAppStack', {
  env,
  repositoryName: 'irongrid-game-server',
  imageTag: (app.node.tryGetContext('imageTag') as string | undefined) ?? 'latest',
});
appStack.addStackDependency(buildStack);

cdk.Tags.of(app).add('Project', 'IronGrid');
cdk.Tags.of(app).add('Event', 'HackathonAWSDesdeCero');

cdk.Aspects.of(app).add(new AwsSolutionsChecks({ verbose: true }));
