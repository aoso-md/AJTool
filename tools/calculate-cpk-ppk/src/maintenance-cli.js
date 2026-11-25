import { request } from 'node:http';
import { open, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const [socketPath, action, output] = process.argv.slice(2);
const methods = {status:'GET', pause:'POST', resume:'POST', snapshot:'GET'};
if (!socketPath || !Object.hasOwn(methods, action) || (action === 'snapshot') !== Boolean(output)) {
  console.error('Usage: node src/maintenance-cli.js SOCKET status|pause|resume|snapshot [NEW_SNAPSHOT_FILE]');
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
    if (action === 'snapshot') {
      const file = await open(output, 'wx', 0o600);
      try {
        await pipeline(response, file.createWriteStream());
      } catch (error) {
        await file.close();
        await unlink(output);
        throw error;
      }
      console.log('Snapshot saved to the requested file');
    } else {
      for await (const chunk of response) process.stdout.write(chunk);
      process.stdout.write('\n');
    }
  } catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
  }
}
