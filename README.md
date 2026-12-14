# @q-pay/sdk

Серверный клиент тестовых счетов QPay в Кыргызстане. Node.js 22+, ESM, декларации TypeScript в комплекте. Сборка и зависимости времени выполнения не нужны.

**Только учебный режим `test`, валюта KGS.** Связи с банком, движения денег и вебхуков нет. В течение 30 минут гость сам открывает страницу счёта и подтверждает учебный платёж. SDK не переходит по ссылке и не может подтвердить платёж.

## Быстрый старт из пустой папки

Понадобятся Node.js 22 с npm, Bash и браузер на этой же машине:

```bash
mkdir qpay-node-demo && cd qpay-node-demo
npm init -y
npm install @q-pay/sdk
```

Владелец выпускает и отзывает ключ в кабинете интеграций QPay. Введите его без эха в том же терминале (без трассировки команд). Для обычного запуска оставьте адрес по умолчанию:

```bash
unset QPAY_BASE_URL
read -r -s -p 'Ключ QPay: ' QPAY_API_KEY; printf '\n'
export QPAY_API_KEY
```

Сохраните следующий пример как `demo.mjs` в новой папке. Это также [examples/demo.mjs](examples/demo.mjs) в репозитории. Нужна приватная папка, не каталог веб-сервера.

```js
import { writeFile, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { QPayClient, QPayError } from '@q-pay/sdk';

// В приложении загрузите эти значения из БД, не генерируйте их при повторе.
const order = { orderId: 'demo-node-001', amount: '125.50', description: 'Учебный заказ' };

async function create(client) {
  try {
    return await client.createCheckout(order);
  } catch (e) {
    if (!(e instanceof QPayError) || !['network', 'timeout'].includes(e.kind) ||
        (e.status !== null && e.status !== 200)) throw e;
    return client.createCheckout(order); // Один повтор с теми же условиями.
  }
}

async function waitForGuest(url) {
  const file = 'qpay-guest.html';
  const link = `<meta charset="utf-8"><a rel="noreferrer" href="${url}">Открыть счёт</a>`;
  await writeFile(file, link, { flag: 'wx', mode: 0o600 });
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await terminal.question('Откройте qpay-guest.html, подтвердите на странице и нажмите Enter. ');
  } finally {
    terminal.close();
    await unlink(file);
  }
}

async function main() {
  const client = new QPayClient();
  const first = await create(client);
  if (first.status === 'pending') await waitForGuest(first.checkoutUrl);

  const current = await client.getCheckout(order.orderId);
  const previous = first.receipt;
  if (current.orderId !== order.orderId || current.amount !== order.amount ||
      current.description !== order.description || current.checkoutUrl !== first.checkoutUrl ||
      current.expiresAt !== first.expiresAt ||
      (first.status === 'expired' && current.status !== 'expired') ||
      (previous && (previous.id !== current.receipt?.id ||
                    previous.confirmedAt !== current.receipt?.confirmedAt))) {
    throw new Error('Сверка не пройдена');
  }
  if (current.status === 'confirmed' && current.receipt) {
    // Здесь сохраните receipt.id и receipt.confirmedAt один раз для этого заказа.
    console.log('Учебное подтверждение проверено.');
  } else {
    console.log(current.status === 'expired' ? 'Срок истёк.' : 'Ожидается подтверждение.');
  }
}

main().catch(e => {
  if (e instanceof QPayError) console.error('QPay:', e.kind, e.status ?? '—');
  else console.error('Проверьте файл примера и совпадение данных счёта.');
  process.exitCode = 1;
});
```

```bash
node demo.mjs
```

Если счёт ожидает подтверждения, откройте **файл** `qpay-guest.html` в браузере, перейдите по ссылке, подтвердите учебный платёж и вернитесь в терминал. Нажмите Enter: пример удалит файл и запросит статус с сервера. Enter сам по себе ничего не подтверждает. Если счёт уже подтверждён или истёк, пример сразу выполнит сверку.

Файл создаётся без перезаписи, с правами `0600` на Unix. При аварийной остановке удалите оставшийся файл перед повторным запуском. После работы выполните `unset QPAY_API_KEY`. Не отправляйте ключ в браузер, не записывайте ключ, заголовки, ссылку гостя, ответы целиком или квитанции в логи. В приложении отдавайте `checkoutUrl` только гостю соответствующего заказа.

## Песочница и QR

Для проекта из тестового кабинета QPay укажите его адрес API явно. Ключи разных стендов не взаимозаменяемы. Клиент не переносит ключи между адресами и не следует перенаправлениям.

```js
import { QPayClient } from '@q-pay/sdk';

const client = new QPayClient({ baseUrl: 'https://sandbox-api.qpay.kg' });
const order = await client.createCheckout({ orderId: 'shop-42', amount: '15', description: 'Урок' });
// order.checkoutUrl → https://sandbox-pay.qpay.kg/c/<токен>
// order.qrUrl → SVG для экрана продавца, пока status === 'pending'
```

Показывайте SVG только покупателю, не передавайте ключ в браузер. QR открывает тестовый счёт по обычной камере телефона, это не банковский ELQR. Само открытие ничего не подтверждает. У подтверждённого или истёкшего счёта `qrUrl: null`. На старом стенде и в локальном режиме поле отсутствует.

## Встраивание в сервер

```js
import { QPayClient } from '@q-pay/sdk';

const client = new QPayClient({ timeoutMs: 10_000 });
const first = await client.createCheckout({ orderId: 'shop-42', amount: '15', description: 'Урок' });
// Позже, после действия гостя:
const current = await client.getCheckout(first.orderId);
```

- `new QPayClient({ apiKey, baseUrl, timeoutMs })`: все параметры необязательны. По умолчанию ключ берётся из `QPAY_API_KEY` (обязателен), адрес — из `QPAY_BASE_URL` либо `https://builder.qpay.kg`. Явные параметры имеют приоритет. Таймаут — положительное целое число миллисекунд, по умолчанию 10 000, включая чтение тела.
- Разрешены `https://sandbox-api.qpay.kg` и прежний `https://builder.qpay.kg` без пути, данных пользователя, запроса и фрагмента. Можно поставить завершающий `/`. Для локального сервера с **фиктивным ключом** можно явно задать, например, `QPAY_BASE_URL=http://127.0.0.1:8080` (разрешены HTTP/HTTPS на `127.x.x.x`, `[::1]` и `localhost`). Не берите адрес из пользовательского запроса.
- `createCheckout({ orderId, amount, description })` выполняет `PUT /v1/orders/{orderId}/checkout` с JSON из двух полей: `amount`, `description`. `getCheckout(orderId)` выполняет GET по тому же пути без тела. Оба запроса используют `Authorization: Bearer …`, без cookie и переходов по редиректам.
- `orderId` — строго `^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$`. Сумма — **строка**, больше нуля, до 12 цифр в целой части без ведущих нулей, кроме самого `0`. После необязательной точки — одна или две цифры. `"15"` станет `"15.00"`, `"0.1"` — `"0.10"`. Не передавайте `number`. Описание — непустая строка, не только пробелы, до 500 символов Unicode. Пробелы по краям сохраняются.

Оба метода возвращают `Promise<Checkout>`. Результат — плоский объект с `orderId`, `description`, `amount`, `currency: 'KGS'`, `mode: 'test'`, `checkoutUrl`, `expiresAt` (ISO 8601 UTC), `delivery: null`, `status` и `receipt`:

| `status` | `receipt` | Что делать |
| --- | --- | --- |
| `pending` | `null` | Передать ссылку гостю, позже снова сделать GET. |
| `confirmed` | `{ id, confirmedAt }` | Сверить и учесть единственную квитанцию. Время — ISO 8601 UTC. |
| `expired` | `null` | Этот счёт больше не подтверждается. |

Клиент принимает только HTTP 200 с JSON по контракту (до 64 КиБ), проверяет заказ, поля, даты, статус и квитанцию, а на PUT также сумму и описание. Для `sandbox-api.qpay.kg` адрес гостя — только `https://sandbox-pay.qpay.kg`. Для прежнего и локального API ссылка начинается с нормализованного адреса этого API. Далее всегда `/c/<токен>`: один сегмент из латинских букв, цифр, `_` и `-`, без дополнительных параметров. При локальном API это локальный адрес и порт; ссылка на production не принимается. Типы `Checkout`, `Receipt`, `CreateCheckoutInput`, `QPayOptions` и `QPayErrorKind` доступны через `import type`.

## Повтор после обрыва и сверка

1. До первого PUT сохраните владельца, `orderId`, сумму с двумя знаками и точное описание. Если ответ потерян, сервер уже мог создать счёт. Повторите **тот же PUT** для того же владельца, как в `create` выше. Сам SDK не делает повторов. Если второй ответ тоже потерян, можно позже снова запустить пример с прежними значениями или запросить GET.
2. Уникальна пара `(владелец, orderId)`. Повтор возвращает тот же счёт и текущий статус даже после подтверждения или истечения срока. Нового срока не будет. Изменение условий даёт 409. Новый `orderId` нужен только для намеренно нового заказа.
3. Для сверки используйте серверный GET и данные своего заказа, а не сообщение браузера. Клиент не хранит заказы: сравните сумму и описание с БД. Учитывайте только `confirmed` с квитанцией. В одной транзакции привяжите `receipt.id` и `receipt.confirmedAt` к паре `(владелец, orderId)` и отметьте учебный заказ один раз. При повторе сравните оба поля с сохранёнными: совпадение не требует действия, расхождение или чужой ID квитанции — повод остановить обработку.

### Ошибки

`QPayError` содержит `kind` и `status` (HTTP-код или `null`, если его нет). `validation` — локальная проверка, `timeout` — истёк таймаут, `network` — сбой соединения, `http` — ошибка API с JSON `{ error: строка }`, `protocol` — неожиданный статус, редирект, повреждённый или несогласованный ответ. Текст сервера не переносится в исключение.

| HTTP | Действие |
| --- | --- |
| 400 | Проверить входные данные. |
| 401 | Проверить ключ и владельца. |
| 404 | GET не нашёл заказ этого владельца. Проверить сохранённый ID. |
| 409 | Не менять условия при повторе. Сверить исходный заказ. |
| 429 | Отложить запрос; не повторять в тесном цикле. |

Ошибка, в том числе `protocol` при HTTP 200, не является подтверждением.

## Автономные тесты

В корне репозитория, без установки пакетов и без ключа:

```bash
npm test
```

Тесты поднимают локальный HTTP-сервер на случайном порту и не открывают ссылки гостя.
