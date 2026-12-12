param(
  [string]$Profile = "antigravity",
  [string]$Region = "us-east-2"
)

$ErrorActionPreference = "Stop"

Write-Host "1/4 Reading IronGridBuildStack outputs..." -ForegroundColor Cyan
$outputsJson = aws cloudformation describe-stacks `
  --stack-name IronGridBuildStack `
  --region $Region `
  --profile $Profile `
  --query "Stacks[0].Outputs" `
  --output json

$outputs = $outputsJson | ConvertFrom-Json
$bucket = ($outputs | Where-Object { $_.OutputKey -eq "BuildSourceBucketName" }).OutputValue
$project = ($outputs | Where-Object { $_.OutputKey -eq "CodeBuildProjectName" }).OutputValue

if (-not $bucket -or -not $project) {
  throw "Could not find BuildSourceBucketName or CodeBuildProjectName in IronGridBuildStack outputs."
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) "irongrid-build-src"
$zipPath = Join-Path ([System.IO.Path]::GetTempPath()) "irongrid-source.zip"

if (Test-Path $tempDir) { Remove-Item $tempDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
New-Item -ItemType Directory -Path $tempDir | Out-Null

Write-Host "2/4 Packaging minimal game-server build context..." -ForegroundColor Cyan
Copy-Item (Join-Path $repoRoot "package.json") $tempDir
Copy-Item (Join-Path $repoRoot "tsconfig.base.json") $tempDir
New-Item -ItemType Directory -Path (Join-Path $tempDir "packages\shared") -Force | Out-Null
Copy-Item (Join-Path $repoRoot "packages\shared\package.json") (Join-Path $tempDir "packages\shared")
Copy-Item (Join-Path $repoRoot "packages\shared\tsconfig.json") (Join-Path $tempDir "packages\shared")
Copy-Item (Join-Path $repoRoot "packages\shared\src") (Join-Path $tempDir "packages\shared\src") -Recurse

New-Item -ItemType Directory -Path (Join-Path $tempDir "apps\game-server") -Force | Out-Null
Copy-Item (Join-Path $repoRoot "apps\game-server\package.json") (Join-Path $tempDir "apps\game-server")
Copy-Item (Join-Path $repoRoot "apps\game-server\tsconfig.json") (Join-Path $tempDir "apps\game-server")
Copy-Item (Join-Path $repoRoot "apps\game-server\Dockerfile") (Join-Path $tempDir "apps\game-server")
Copy-Item (Join-Path $repoRoot "apps\game-server\src") (Join-Path $tempDir "apps\game-server\src") -Recurse

# Create POSIX-compatible zip (forward slashes for Linux CodeBuild)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
Get-ChildItem -Path $tempDir -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($tempDir.Length + 1).Replace('\', '/')
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
}
$zip.Dispose()

Write-Host "3/4 Uploading source.zip to s3://$bucket/source.zip..." -ForegroundColor Cyan
aws s3 cp $zipPath "s3://$bucket/source.zip" --region $Region --profile $Profile

Write-Host "4/4 Starting AWS CodeBuild ARM64 build ($project)..." -ForegroundColor Cyan
$buildId = aws codebuild start-build `
  --project-name $project `
  --region $Region `
  --profile $Profile `
  --query "build.id" `
  --output text

Write-Host "Build started: $buildId" -ForegroundColor Green

while ($true) {
  Start-Sleep -Seconds 5
  $status = aws codebuild batch-get-builds `
    --ids $buildId `
    --region $Region `
    --profile $Profile `
    --query "builds[0].buildStatus" `
    --output text
  Write-Host "  status: $status"
  if ($status -eq "SUCCEEDED") {
    Write-Host "ARM64 image successfully built and pushed to ECR!" -ForegroundColor Green
    break
  }
  if ($status -in @("FAILED", "FAULT", "STOPPED", "TIMED_OUT")) {
    throw "CodeBuild failed with status: $status"
  }
}

Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
