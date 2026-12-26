<?php

// Run by tests/mysql-shim.test.mjs: a long statement must do what MySQL would do
// with it whole. Argument: a directory built by scripts/fetch-mysql-shim.sh.
// The class is renamed because a PHP CLI usually has the real mysqli.
require $argv[1] . '/autoload.php';
$source = file_get_contents(__DIR__ . '/../php/mysqli.php');
$class = substr($source, strpos($source, "class mysqli\n"));
eval(str_replace("class mysqli\n", "class PlaygroundMysqli\n", $class));

function same(mixed $expected, mixed $actual, string $what): void
{
    if ($expected !== $actual) {
        exit("$what: expected " . json_encode($expected) . ', got ' . json_encode($actual));
    }
}

/** How FacturaScripts' MysqlEngine::exec() runs a script. */
function run(object $db, string $sql): bool
{
    if ($db->multi_query($sql)) {
        while ($db->more_results() && $db->next_result());
    }

    return $db->errno === 0;
}

$batches = (new ReflectionMethod('PlaygroundMysqli', 'batches'))->getClosure();
$rows = [];
for ($i = 1; $i <= 4000; $i++) {
    $rows[] = "($i,'a),(b;''x\\'y\\\\$i',-1.5)";
}
$all = implode(',', $rows);
$upsert = ' ON DUPLICATE KEY UPDATE c = 2';
foreach (['INSERT INTO t (`a`,`b`,`c`) VALUES', 'INSERT INTO `t` VALUES', 'INSERT IGNORE INTO t VALUES'] as $head) {
    foreach (['', $upsert] as $tail) {
        $parts = $batches("$head $all$tail");
        same(true, count($parts) > 1, "$head$tail is split");
        $joined = array_map(static fn ($part) => trim(substr($part, strlen($head), strlen($part) - strlen("$head$tail"))), $parts);
        same("$head $all$tail", "$head " . implode(',', $joined) . $tail, "rows of $head$tail");
    }
}
foreach ([',(NOW(),1,2)', ' AS new ON DUPLICATE KEY UPDATE c = new.c'] as $tail) {
    same(["INSERT INTO t VALUES $all$tail"], $batches("INSERT INTO t VALUES $all$tail"), "left whole with $tail");
}

$db = new PlaygroundMysqli(':memory:', '', '', 'fs');
$count = static fn (): int => (int) $db->query('SELECT COUNT(*) AS n FROM t')->fetch_assoc()['n'];
$last = static fn (): int => (int) $db->query('SELECT LAST_INSERT_ID() AS id')->fetch_assoc()['id'];
same(true, run($db, 'CREATE TABLE t (a INTEGER NOT NULL AUTO_INCREMENT, b VARCHAR(50), c DOUBLE, PRIMARY KEY (a)) ENGINE=InnoDB'), 'create');

// A failed statement inserts nothing and leaves the caller's transaction alone.
foreach ([false, true] as $inTransaction) {
    $db->query('DELETE FROM t');
    if ($inTransaction) {
        $db->query('START TRANSACTION');
        $db->query("INSERT INTO t VALUES (9000,'mine',1)");
    }
    same(false, run($db, "INSERT INTO t VALUES $all,(1,'repeated',1)"), 'repeated key');
    same(1062, $db->errno, "errno of '{$db->error}'");
    same($inTransaction, $db->engine()->inTransaction(), 'transaction');
    same((int) $inTransaction, $count(), 'rows after a failure');
    if ($inTransaction) {
        $db->query('COMMIT');
    }
}

// The whole statement is reported, not its last batch.
$db->query('DELETE FROM t');
$new = implode(',', array_map(static fn ($i) => "(NULL,'" . str_repeat('x', 20) . "$i',1)", range(1, 3000)));
same(true, run($db, "INSERT INTO t VALUES $new"), 'insert');
same([3000, 9001], [$db->affected_rows, $db->insert_id], 'affected_rows and insert_id');
same(9001, $last(), 'LAST_INSERT_ID() with generated ids');
same(false, $db->engine()->inTransaction(), 'transaction after a success');
$db->query('DELETE FROM t');
same(true, run($db, "INSERT INTO t VALUES $all"), 'insert with ids');
same(9001, $last(), 'LAST_INSERT_ID() with ids in the rows');

// A comment at the end of a statement, in a long script.
$db->query('DELETE FROM t');
$long = str_repeat('x', 40000);
same(true, run($db, "INSERT INTO t VALUES (1,'a',1) -- $long\n;\nINSERT INTO t VALUES (2,'b',1) # last\n;"), $db->error);
same(2, $count(), 'rows of the script');

same(['', '5'], [$db->escape_string(null), $db->real_escape_string(5)], 'escape');

echo 'ok';
