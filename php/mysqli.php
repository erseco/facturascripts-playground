<?php

/**
 * The global mysqli class for PHP WASM, which has no mysqli extension.
 *
 * Only loaded with ?db=mysql, from the PHP prepend file. FacturaScripts'
 * MysqlEngine (and plugins that use the class) then run unmodified: the
 * statements are answered by mysql-shim on a SQLite file.
 *
 * scripts/build-facturascripts-bundle.sh copies this file next to the library,
 * at /www/facturascripts/mysql-shim/mysqli.php.
 */

// No strict_types here: like the extension, escape_string() accepts a number.

require_once __DIR__ . '/autoload.php';

define('MYSQLI_STORE_RESULT', 0);
define('MYSQLI_USE_RESULT', 1);
define('MYSQLI_ASSOC', 1);
define('MYSQLI_NUM', 2);
define('MYSQLI_BOTH', 3);

/**
 * Every property and method that is not here belongs to the library's
 * connection, which works like mysqli with exceptions off.
 *
 * @mixin \MysqlShim\Mysqli\Connection
 */
class mysqli
{
    /** Longer INSERT statements are run in batches of about this many bytes. */
    private const BATCH_BYTES = 32768;

    private \MysqlShim\Mysqli\Connection $connection;

    /** @var list<list<string>> The batches of each statement of a long script that has not run yet. */
    private array $pending = [];

    /**
     * @param string $hostname Path of the SQLite file: there is no server to name.
     */
    public function __construct(
        string $hostname,
        string $username = '',
        string $password = '',
        string $database = '',
        int $port = 0
    ) {
        $version = '8.4.0';
        $engine = \MysqlShim\Engine::open($hostname, [
            'database' => $database,
            'mysql_version' => 80400,
            'variables' => ['version' => $version],
        ]);
        $this->connection = new \MysqlShim\Mysqli\Connection($engine, $version . '-sqlite');
    }

    /**
     * Does nothing: DataBase::exec() opens and commits its own transactions, and
     * with autocommit off the library would open one for every SELECT as well.
     */
    public function autocommit(bool $enable): bool
    {
        return true;
    }

    /**
     * Seeds such as the cities are one INSERT with thousands of rows. Parsing it
     * whole takes more memory than PHP has here, so it is run in batches.
     */
    public function multi_query(string $sql): bool
    {
        $this->pending = strlen($sql) > self::BATCH_BYTES
            ? array_map(self::batches(...), \MysqlShim\SqlScanner::split($sql))
            : [];

        return $this->pending === [] ? $this->connection->multi_query($sql) : $this->next_result();
    }

    public function more_results(): bool
    {
        return $this->pending !== [] || $this->connection->more_results();
    }

    public function next_result(): bool
    {
        if ($this->pending === []) {
            return $this->connection->next_result();
        }
        $batches = array_shift($this->pending);
        $done = count($batches) === 1 ? $this->connection->multi_query($batches[0]) : $this->runBatches($batches);
        if (!$done) {
            // Like the server, give up on the statements after the one that failed.
            $this->pending = [];
        }

        return $done;
    }

    /**
     * The batches are one statement for the caller: all of its rows go in, or none.
     *
     * @param non-empty-list<string> $batches
     */
    private function runBatches(array $batches): bool
    {
        $db = $this->connection;
        [$start, $undo, $end] = $db->engine()->inTransaction()
            ? ['SAVEPOINT playground_batch', 'ROLLBACK TO SAVEPOINT playground_batch', 'RELEASE SAVEPOINT playground_batch']
            : ['START TRANSACTION', 'ROLLBACK', 'COMMIT'];
        $lastId = static fn (string $set = ''): int => (int) $db->query("SELECT LAST_INSERT_ID($set) AS id")->fetch_assoc()['id'];
        $previous = $lastId();
        $lastId('0');
        $rows = $id = $generated = 0;
        $db->query($start);
        foreach ($batches as $batch) {
            if ($db->query($batch) === false) {
                $failure = [$db->error, $db->errno, $db->sqlstate];
                $db->query($undo);
                $lastId((string) $previous);
                [$db->error, $db->errno, $db->sqlstate] = $failure;
                $db->affected_rows = -1;

                return false;
            }
            $rows += $db->affected_rows;
            $id = $id ?: $db->insert_id;
            $generated = $generated ?: $lastId();
        }
        // The first generated id, or the one there was when the rows bring their own.
        $lastId((string) ($generated ?: $previous));
        if ($db->query($end) === false) {
            return false;
        }
        $db->affected_rows = $rows;
        $db->insert_id = $id;

        return true;
    }

    /**
     * @return non-empty-list<string> The statement itself unless it is INSERT … VALUES with
     *                                plain rows and, after them, at most ON DUPLICATE KEY UPDATE.
     */
    private static function batches(string $sql): array
    {
        $string = "'(?:[^'\\\\]|\\\\.|'')*+'";
        $row = '~\G\s*+(\((?:[^()\'"`#/-]|-(?!-)|' . $string . ')*+\))\s*+(,|$|(?=ON\s+DUPLICATE\s+KEY\s+UPDATE\s))~si';
        if (
            strlen($sql) <= self::BATCH_BYTES
            || preg_match('~^INSERT\s+(?:IGNORE\s+)?INTO\s+[^\s(]+\s*(?:\([^()]*\)\s*)?VALUES~i', $sql, $head) !== 1
        ) {
            return [$sql];
        }

        $batches = [];
        $rows = '';
        $offset = strlen($head[0]);
        do {
            if (preg_match($row, $sql, $match, 0, $offset) !== 1) {
                // An expression, or something else after the rows: leave the statement alone.
                return [$sql];
            }
            $offset += strlen($match[0]);
            $rows .= ($rows === '' ? ' ' : ',') . $match[1];
            if ($match[2] === '' || strlen($rows) > self::BATCH_BYTES) {
                $batches[] = $head[0] . $rows;
                $rows = '';
            }
        } while ($match[2] !== '');
        $upsert = substr($sql, $offset);

        return $upsert === '' ? $batches : array_map(static fn (string $batch): string => "$batch $upsert", $batches);
    }

    /** Null and numbers are accepted, as the extension does. */
    public function escape_string(?string $string): string
    {
        return $this->connection->real_escape_string((string) $string);
    }

    public function real_escape_string(?string $string): string
    {
        return $this->escape_string($string);
    }

    public function __get(string $name): mixed
    {
        return $this->connection->$name;
    }

    public function __isset(string $name): bool
    {
        return isset($this->connection->$name);
    }

    public function __call(string $name, array $arguments): mixed
    {
        return $this->connection->$name(...$arguments);
    }
}
