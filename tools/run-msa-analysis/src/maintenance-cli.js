import { request } from 'node:http';

const [socketPath, action, output] = process.argv.slice(2);
const methods = {status:'GET', pause:'POST', resume:'POST'};
if (!socketPath || !Object.hasOwn(methods, action) || output !== undefined) {
  console.error('Usage: node src/maintenance-cli.js SOCKET status|pause|resume');
  process.exitCode = 2;
} else {
  try {
    const response = await new Promise((resolve, reject) => {
      const req = request({socketPath, path:'/' + action, method:methods[action]}, resolve);
      req.on('error', reject);
      req.end();
    });
    if (response.statusCode >= 300) {
      response.resume();
      throw Error('Maintenance request returned HTTP ' + response.statusCode);
    }
    for await (const chunk of response) process.stdout.write(chunk);
  } catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
  }
}
