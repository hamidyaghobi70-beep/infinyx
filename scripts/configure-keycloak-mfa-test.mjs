const required = [
  "INFINYX_KEYCLOAK_ADMIN_TOKEN",
  "INFINYX_KEYCLOAK_BASE_URL",
  "INFINYX_KEYCLOAK_REALM",
  "INFINYX_KEYCLOAK_CLIENT_UUID",
  "INFINYX_KEYCLOAK_MFA_REQUIRED_ACR"
];
for (const name of required) {
  if (!process.env[name]) throw new Error(\`Missing \${name}\`);
}

const base = process.env.INFINYX_KEYCLOAK_BASE_URL.replace(/\/+$/u, "");
const realm = encodeURIComponent(process.env.INFINYX_KEYCLOAK_REALM);
const token = process.env.INFINYX_KEYCLOAK_ADMIN_TOKEN;
const clientUuid = encodeURIComponent(process.env.INFINYX_KEYCLOAK_CLIENT_UUID);
const acr = process.env.INFINYX_KEYCLOAK_MFA_REQUIRED_ACR;
const flowAlias = "infinyx-browser-step-up";
const authFlowAlias = "INFINYX Auth Flow";
const levelOneAlias = "INFINYX Level 1";
const levelTwoAlias = "INFINYX Level 2";

async function admin(method, path, body) {
  const response = await fetch(\`\${base}/admin/realms/\${realm}\${path}\`, {
    method,
    headers: {
      authorization: \`Bearer \${token}\`,
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error(\`Keycloak Admin API \${method} \${path} failed (\${response.status}): \${detail}\`);
  }
  if (response.status === 204 || response.status === 201 || response.status === 202) {
    return { location: response.headers.get("location") };
  }
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

async function addExecution(parentAlias, provider, priority) {
  await admin("POST", \`/authentication/flows/\${encodeURIComponent(parentAlias)}/executions/execution\`, {
    provider,
    priority
  });
  const executions = await admin("GET", \`/authentication/flows/\${encodeURIComponent(parentAlias)}/executions\`);
  const execution = executions.find(item => item.providerId === provider && item.priority === priority);
  if (!execution?.id) throw new Error(\`Keycloak did not expose execution \${provider} in \${parentAlias}\`);
  return execution;
}

async function addSubflow(parentAlias, alias, priority, requirement) {
  await admin("POST", \`/authentication/flows/\${encodeURIComponent(parentAlias)}/executions/flow\`, {
    alias,
    type: "basic-flow",
    provider: "",
    priority,
    description: \`INFINYX disposable test subflow: \${alias}\`
  });
  const executions = await admin("GET", \`/authentication/flows/\${encodeURIComponent(parentAlias)}/executions\`);
  const execution = executions.find(item => item.displayName === alias && item.priority === priority);
  if (!execution?.id || !execution.flowId) throw new Error(\`Keycloak did not expose subflow \${alias}\`);
  await admin("PUT", \`/authentication/flows/\${encodeURIComponent(parentAlias)}/executions\`, {
    id: execution.id,
    requirement,
    priority
  });
  return alias;
}

async function configureExecution(execution, alias, config) {
  await admin("POST", \`/authentication/executions/\${encodeURIComponent(execution.id)}/config\`, {
    alias,
    config
  });
}

async function addLevel(parentAlias, alias, level, maxAge, factorProvider, factorReference) {
  const levelFlow = await addSubflow(parentAlias, alias, level, "CONDITIONAL");
  const condition = await addExecution(levelFlow, "conditional-level-of-authentication", 0);
  await configureExecution(condition, \`\${alias} condition\`, {
    "loa-condition-level": String(level),
    "loa-max-age": String(maxAge)
  });
  const factor = await addExecution(levelFlow, factorProvider, 1);
  await configureExecution(factor, \`\${alias} \${factorReference} AMR\`, {
    "default.reference.value": factorReference,
    "default.reference.maxAge": String(maxAge)
  });
}

await admin("POST", "/authentication/flows", {
  alias: flowAlias,
  description: "INFINYX disposable browser flow with password LoA 1 and OTP step-up LoA 2",
  providerId: "basic-flow",
  topLevel: true,
  builtIn: false
});

const cookie = await addExecution(flowAlias, "auth-cookie", 0);
await admin("PUT", \`/authentication/flows/\${encodeURIComponent(flowAlias)}/executions\`, {
  id: cookie.id,
  requirement: "ALTERNATIVE",
  priority: 0
});

await addSubflow(flowAlias, authFlowAlias, 1, "ALTERNATIVE");
await addLevel(authFlowAlias, levelOneAlias, 1, 36_000, "auth-username-password-form", "pwd");
await addLevel(authFlowAlias, levelTwoAlias, 2, 0, "auth-otp-form", "otp");

const realmState = await admin("GET", "");
realmState.browserFlow = flowAlias;
realmState.attributes = {
  ...(realmState.attributes ?? {}),
  "acr.loa.map": JSON.stringify({
    "urn:rinovyx:loa:1": 1,
    [acr]: 2
  })
};
realmState.otpPolicyType = "totp";
realmState.otpPolicyAlgorithm = "HmacSHA1";
realmState.otpPolicyDigits = 6;
realmState.otpPolicyPeriod = 30;
await admin("PUT", "", realmState);

const scopes = await admin("GET", "/client-scopes");
const acrScope = scopes.find(scope => scope.name === "acr");
if (!acrScope?.id) throw new Error("Keycloak realm default 'acr' client scope is missing");
const acrMappers = await admin("GET", \`/client-scopes/\${encodeURIComponent(acrScope.id)}/protocol-mappers/models\`);
if (!acrMappers.some(mapper => mapper.protocolMapper === "oidc-acr-mapper")) {
  throw new Error("Keycloak 'acr' client scope does not contain the signed ACR LoA mapper");
}
const defaultScopes = await admin("GET", \`/clients/\${clientUuid}/default-client-scopes\`);
if (!defaultScopes.some(scope => scope.id === acrScope.id)) {
  await admin("PUT", \`/clients/\${clientUuid}/default-client-scopes/\${encodeURIComponent(acrScope.id)}\`);
}

await admin("POST", \`/clients/\${clientUuid}/protocol-mappers/models\`, {
  name: "INFINYX signed AMR",
  protocol: "openid-connect",
  protocolMapper: "oidc-amr-mapper",
  config: {
    "id.token.claim": "true",
    "access.token.claim": "true",
    "introspection.token.claim": "true"
  }
});

const realmCheck = await admin("GET", "");
if (realmCheck.browserFlow !== flowAlias ||
    realmCheck.attributes?.["acr.loa.map"] !== JSON.stringify({
      "urn:rinovyx:loa:1": 1,
      [acr]: 2
    })) {
  throw new Error("Keycloak MFA browser-flow or ACR-to-LoA binding did not persist");
}

const finalExecutions = await admin("GET", \`/authentication/flows/\${encodeURIComponent(flowAlias)}/executions\`);
if (!finalExecutions.some(item => item.providerId === "auth-cookie" && item.requirement === "ALTERNATIVE")) {
  throw new Error("Keycloak browser flow cookie execution is not alternative");
}

process.stdout.write("Configured disposable Keycloak password LoA 1, mandatory OTP LoA 2, signed ACR and AMR claims.\n");
