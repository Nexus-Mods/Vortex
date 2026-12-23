# **Vortex code standards and style guides**

### **Clean Code: The Boy Scout Rule**

The rule of the boy scouts is:

> Always leave the campground cleaner than you found it

When you find a mess on the ground, clean it, it doesn’t matter who did it. Your job is always to leave the ground cleaner for the next campers.

We apply this rule to our code, too; every time we have to refactor or improve old code, we also take care of updating it to our current quality standards.

## **Javascript/Typescript**

### **_Baseline_**

_Unless otherwise noted below we follow the airbnb coding guidelines as formulated here: <https://github.com/airbnb/javascript>_

### **Line limit**

We agreed to have a soft limit of **100 characters per line and a hard limit of 150**; This will make it easier to have multiple files open side by side in your IDE.

### **The length of functions should not be very large:**

Lengthy functions are complicated to understand. That’s why functions should be small enough to carry out small work, and long functions should be broken into small ones for completing small tasks.

We have a soft limit of **25 lines per function.**

#### **Async and Promises**

Use `async` and `await`, and avoid having long promise chains.

Avoid using Bluebird. Use ES6 promises instead; when vortex was written, ES Promises were incomplete, so we used Bluebird; this is not the case anymore.

To get rid of `Bluebird` we have to avoid certain constructs that are widely in use in Vortex but are Bluebird extensions:

```
somethingAsync().catch(ExceptionType, err => { … }) // NO

somethingAsync().catch(err => { if (err instanceof ExceptionType) { … } else { return Promise.reject(err); } }) // YES

Promise.map(stuff, item => somethingAsync(item)) // NO

Promise.all(stuff.map(item => somethingAsync(item))) // YES

for (const item of stuff) { await somethingAsync(item) } // ALSO YES
```

### **Naming conventions**

#### **React**

We enforce **PascalCase** for user-defined JSX components.

```
<TestComponent />

<TestComponent>
```

#### **Types**

Use PascalCase for type names.

```
type NotificationFunc = (dismiss: NotificationDismiss) => void;
```

#### **Type `Any`**

The `no-explicit-any` lint rule is only a warning in parts of the codebase, but this does not mean you can use `Any` freely.

Use `Any` only when stricly necessary

#### **Interfaces**

We use I as a prefix for our interfaces. This is because most of the team has a C# background.

```
interface IBaseProps {}
```

#### **Enums**

Use PascalCase for enum values.

```
export enum Decision {}
```

#### **Functions**

Use camelCase for function names.

```
function fetchReduxState(tries: number = 5) {}
```

#### **Property names and local variables**

Use camelCase for property names and local variables.

```
let visibleLineCount = 0;

const copy = ordered.slice();
```

#### **Private properties**

Prefer JavaScript private fields prefixed with `#` over TypeScript privately marked fields using the `private` modifier:

```typescript
class Foo {
    #preferred: boolean;
}
```

#### **Const and Globals**

We use UPPER_SNAKE_CASE for global and/or exported variables.

```
export const NEXUS\_MEMBERSHIP\_URL = 'https://users.nexusmods.com/register/memberships';
```

### **Game IDs**

`NexusGameId` is the numeric Nexus Mods id (e.g. 1303), `NexusGameDomain` the nexus
domain slug (e.g. `stardewvalley`), and `VortexGameId` the id Vortex gives a
game internally; all three are branded types in `src/shared/src/types/ids.ts`. They are
different concepts even where their values coincide, so don't interchange
them.

The prefix says whose thing the id identifies: `Vortex*` is a thing on the Vortex side,
`Nexus*` is the Nexus Mods game on the site (one of which can host mods for several
games, e.g. 1704 hosts Skyrim Special Edition and Skyrim VR). `GameUid` is the game's own
id in the Nexus Mods game catalogue; it is opaque, so compare it and never parse it.

- Every field, parameter, return type and action payload that holds a game id, domain or
  Vortex game id is typed with its brand (`NexusGameId`, `NexusGameDomain`, `VortexGameId`). This
  includes state interfaces, action creators, tests, plans and tickets. A
  new field next to a raw `number` or `string` is still branded: existing raw fields are
  debt, not precedent. Brand once where the value enters from outside, from data that
  genuinely is that kind, then keep the brand flowing.
- Before finishing a change or a plan, grep it for `gameId: number`, `gameDomain: string` and
  `gameId: string`. Each hit is a bug unless it is the boundary that brands the value.
- Don't cast across brands (`NexusGameDomain(someVortexGameId)`). A branded type says where the value came from; guessing the origin defeats it.
- Comparisons between different brands are a type error **on purpose**. When you hit one, it means "find the real join", not "cast it", the type checker is pointing at data you don't actually have.
- Look games up and convert between the three with `findGame` and `convertId` (`src/renderer/src/extensions/gamemode_management/queries.ts`, see `docs/state.md`). Don't write ad-hoc lookups over the games list; if a join is missing, add it there.

### **Function Alignment and Formatting**

#### **Parameter alignment**

Either have all parameters and return type on one line if it fits within the soft limit or one line per argument like this:

```
function convertRow<T>(t: TFunction,
                       group: string,
                       rowId: string,
                       value: T)
                       : IRow<T> {
  [...]
}
```

#### **Generic parameters**

We prefer to pass generic parameters, like api or t, as the first parameters to functions.

```
function setShortcut(api: IExtensionApi, t: TFunction, profile: IProfile) {

`  `[...]

}
```

### **Localization**

All text has to be localizable on the front-end side, excluding errors.

The localized text has to be static.

Don’t:

```
const text = something ? 'give you up' : 'let you down'

const song = t(`Never gonna ${text}`)
```

Do:

```
const text = something ? 'give you up' : 'let you down'

const song = t(`Never gonna {{ text }}`,{ replace: { text } })
```

### **Error Logging**

The way our error feedback works is that error reports from users are grouped based on the error message and stack so that we don't get too many duplicates.

If you have a dynamic part in the error message that depends on the users system (or is random or a url or something) it has to be in quotes so that it gets ignored for the purpose of grouping the error reports otherwise every single occurrence of this error (if message is set) will produce a new report.

```
throw new CustomError(`CustomName "${Dynamic information goes here in quotes}"`)

```

### **File naming and folder structure**

_Proposal:
If a file contains primarily a class, interface or react component, the file name matches that class, including case (that is: UpperCamelCase).
Files primarily consisting of free-standing functions use lowerCameCase._

### **Testing**

At the moment, we don’t aim for a 99.9999999% code coverage, but this does not mean we don’t write tests.

We agreed to write a test for all “off-path” and critical behaviors, such as changing the settings for the mod staging folders or the downloads directory. This should ensure that all critical code is tested and reliable.
