import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

// API Gatewayのステージ単位スロットリング（issue #734）。
// デプロイされる内容そのものを確かめるため、serverless packageの生成テンプレートを検証する。
// 反映処理（インラインのLambda）も、テンプレートに入ったコードを取り出して実行する。
let outDir;
let resources;

beforeAll(() => {
  outDir = mkdtempSync(path.join(tmpdir(), 'uchi-stock-package-'));
  // CIは `npx -c "vitest ..."` でテストを起動するため、子プロセスへ npm_config_call が渡る。
  // これが残ると、ここで起動する npx が「-c と位置引数の併用」と解釈してEUSAGEで失敗する
  const env = { ...process.env };
  delete env.npm_config_call;
  execFileSync('npx', ['serverless', 'package', '--stage', 'throttle-test', '--package', outDir], {
    cwd: __dirname,
    env,
    stdio: 'pipe',
  });
  const template = JSON.parse(
    readFileSync(path.join(outDir, 'cloudformation-template-update-stack.json'), 'utf-8')
  );
  resources = template.Resources;
}, 120000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const deploymentLogicalId = () =>
  Object.keys(resources).find((id) => resources[id].Type === 'AWS::ApiGateway::Deployment');

describe('生成テンプレートのスロットリング設定', () => {
  it('ステージ全体で毎秒10・バースト20を指定する', () => {
    const { Type, Properties } = resources.ApiStageThrottle;

    expect(Type).toBe('Custom::ApiStageThrottle');
    expect(Properties).toMatchObject({
      RestApiId: { Ref: 'ApiGatewayRestApi' },
      StageName: 'throttle-test',
      RateLimit: 10,
      BurstLimit: 20,
    });
  });

  it('ステージを作るDeploymentの後に反映する', () => {
    expect(resources.ApiStageThrottle.DependsOn).toContain(deploymentLogicalId());
  });

  it('反映用の権限は、対象ステージの更新だけに絞る', () => {
    const statements = resources.ApiStageThrottleRole.Properties.Policies.flatMap(
      (policy) => policy.PolicyDocument.Statement
    );
    const apiStatements = statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('apigateway:')));

    expect(apiStatements).toHaveLength(1);
    expect([apiStatements[0].Action].flat()).toEqual(['apigateway:PATCH']);
    expect(JSON.stringify(apiStatements[0].Resource)).toContain(
      '/restapis/${ApiGatewayRestApi}/stages/throttle-test'
    );
  });
});

describe('反映処理', () => {
  const invoke = async (requestType, send) => {
    const response = { SUCCESS: 'SUCCESS', FAILED: 'FAILED', send: vi.fn(async () => {}) };
    class APIGatewayClient {
      send(command) {
        return send(command);
      }
    }
    class UpdateStageCommand {
      constructor(input) {
        this.input = input;
      }
    }
    const modules = {
      'cfn-response': response,
      '@aws-sdk/client-api-gateway': { APIGatewayClient, UpdateStageCommand },
    };
    const sandbox = { exports: {}, require: (name) => modules[name], console: { error: vi.fn() } };
    vm.runInNewContext(resources.ApiStageThrottleFunction.Properties.Code.ZipFile, sandbox);

    const event = {
      RequestType: requestType,
      ResourceProperties: { RestApiId: 'abc123', StageName: 'dev', RateLimit: '10', BurstLimit: '20' },
    };
    await sandbox.exports.handler(event, {});
    return response.send;
  };

  it.each(['Create', 'Update'])('%sでステージの既定スロットリングを更新する', async (requestType) => {
    const send = vi.fn(async () => {});

    const reply = await invoke(requestType, send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input).toEqual({
      restApiId: 'abc123',
      stageName: 'dev',
      patchOperations: [
        { op: 'replace', path: '/*/*/throttling/rateLimit', value: '10' },
        { op: 'replace', path: '/*/*/throttling/burstLimit', value: '20' },
      ],
    });
    expect(reply.mock.calls[0][2]).toBe('SUCCESS');
  });

  it('Deleteでは何も変更せず成功を返す', async () => {
    const send = vi.fn(async () => {});

    const reply = await invoke('Delete', send);

    expect(send).not.toHaveBeenCalled();
    expect(reply.mock.calls[0][2]).toBe('SUCCESS');
  });

  it('更新に失敗したらCloudFormationへ失敗を返す', async () => {
    const send = vi.fn(async () => {
      throw new Error('AccessDenied');
    });

    const reply = await invoke('Create', send);

    expect(reply.mock.calls[0][2]).toBe('FAILED');
  });
});
