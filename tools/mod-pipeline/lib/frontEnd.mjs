/** Messages to a front end that started this script with a process channel, such as the TUI. */

/** Sends `message` to the front end, if there is one; resolves once it is sent. */
export const tellFrontEnd = (message) =>
  new Promise((resolve) => {
    if (process.send === undefined) {
      resolve();
    } else {
      process.send(message, () => resolve());
    }
  });
